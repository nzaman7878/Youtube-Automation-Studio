import { QuotaConstants } from '@yt-studio/shared';
import { config } from '../config.js';
import {
  BadRequestError,
  QuotaExceededError,
  YouTubeApiError,
} from '../errors/app-error.js';
import { logger } from '../logger/index.js';
import {
  channelTokenService,
  type IChannelTokenService,
} from './channel-token.service.js';

export type YouTubeApiSurface = 'data' | 'upload' | 'analytics';

const SURFACE_BASE_URLS: Readonly<Record<YouTubeApiSurface, string>> = {
  data: 'https://www.googleapis.com/youtube/v3',
  upload: 'https://www.googleapis.com/upload/youtube/v3',
  analytics: 'https://youtubeanalytics.googleapis.com/v2',
};

const QUOTA_EXCEEDED_REASONS = new Set([
  'quotaExceeded',
  'dailyLimitExceeded',
  'dailyLimitExceededUnreg',
]);

const TRANSIENT_FORBIDDEN_REASONS = new Set([
  'rateLimitExceeded',
  'userRateLimitExceeded',
  'servingLimitExceeded',
]);

export interface YouTubeRetryPolicy {
  maxRetries: number;
  baseDelayMs: number;
  maxDelayMs: number;
  timeoutMs: number;
}

export const DEFAULT_YOUTUBE_RETRY_POLICY: YouTubeRetryPolicy = {
  maxRetries: 3,
  baseDelayMs: 300,
  maxDelayMs: 10_000,
  timeoutMs: 15_000,
};

export interface YouTubeQuotaHookContext {
  workspaceId: string;
  channelId?: string;
  surface: YouTubeApiSurface;
  path: string;
  quotaCost: number;
}

export interface IYouTubeQuotaHook {
  beforeRequest?(context: YouTubeQuotaHookContext): Promise<void>;
  afterRequest?(context: YouTubeQuotaHookContext & { status: number }): Promise<void>;
}

export interface YouTubeRequestOptions {
  surface?: YouTubeApiSurface;
  path: string;
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  query?: Record<string, string | number | boolean | undefined>;
  headers?: Record<string, string>;
  body?: unknown;
  rawBody?: RequestInit['body'];
  workspaceId?: string;
  channelId?: string;
  useApiKey?: boolean;
  quotaCost?: number;
  timeoutMs?: number;
  maxRetries?: number;
  responseType?: 'json' | 'text' | 'raw';
  acceptedStatusCodes?: number[];
}

export interface YouTubeResponse<T = unknown> {
  data: T;
  status: number;
  headers: Headers;
  attempts: number;
  tokenRefreshed: boolean;
}

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
export type SleepFn = (ms: number) => Promise<void>;

interface RawGoogleApiErrorBody {
  error?: {
    code?: number;
    message?: string;
    errors?: Array<{
      reason?: string;
      domain?: string;
      message?: string;
    }>;
  };
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfterMs(retryAfterHeader: string | null, maxDelayMs: number): number | null {
  if (!retryAfterHeader) return null;
  const trimmed = retryAfterHeader.trim();
  if (/^\d+$/.test(trimmed)) {
    return Math.min(maxDelayMs, Math.max(0, Number(trimmed) * 1000));
  }
  const targetMs = Date.parse(trimmed);
  if (!Number.isNaN(targetMs)) {
    return Math.min(maxDelayMs, Math.max(0, targetMs - Date.now()));
  }
  return null;
}

function computeBackoffWithJitterMs(
  attempt: number,
  baseDelayMs: number,
  maxDelayMs: number,
): number {
  const exponential = Math.min(maxDelayMs, baseDelayMs * Math.pow(2, attempt));
  const jitterFactor = 0.5 + Math.random() * 0.5;
  return Math.round(exponential * jitterFactor);
}

function buildRequestUrl(
  surface: YouTubeApiSurface,
  path: string,
  query?: Record<string, string | number | boolean | undefined>,
  apiKey?: string,
): string {
  if (/^https?:\/\//i.test(path)) {
    const url = new URL(path);
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined) url.searchParams.set(k, String(v));
      }
    }
    if (apiKey) url.searchParams.set('key', apiKey);
    return url.toString();
  }

  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const url = new URL(`${SURFACE_BASE_URLS[surface]}${normalizedPath}`);
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined) url.searchParams.set(k, String(v));
    }
  }
  if (apiKey) {
    url.searchParams.set('key', apiKey);
  }
  return url.toString();
}

/**
 * Resilient wrapper around YouTube Data v3, Resumable Upload, and Analytics HTTP APIs.
 * Handles OAuth token injection, automatic single-retry on 401 refresh, Retry-After /
 * jittered exponential backoff for 429 & 5xx errors, quota pre/post hooks, and AbortController timeouts.
 */
export class YouTubeClientService {
  private readonly tokenService: IChannelTokenService;
  private readonly fetchImpl: FetchLike;
  private readonly sleepFn: SleepFn;
  private readonly policy: YouTubeRetryPolicy;
  private readonly apiKeyProvider: () => string | undefined;
  private quotaHook?: IYouTubeQuotaHook;

  constructor(
    tokenService: IChannelTokenService = channelTokenService,
    options: {
      fetchFn?: FetchLike;
      sleepFn?: SleepFn;
      retryPolicy?: Partial<YouTubeRetryPolicy>;
      apiKey?: string;
      quotaHook?: IYouTubeQuotaHook;
    } = {},
  ) {
    this.tokenService = tokenService;
    this.fetchImpl = options.fetchFn ?? fetch;
    this.sleepFn = options.sleepFn ?? defaultSleep;
    this.policy = {
      ...DEFAULT_YOUTUBE_RETRY_POLICY,
      ...options.retryPolicy,
    };
    const explicitKey = options.apiKey;
    this.apiKeyProvider =
      explicitKey !== undefined ? () => explicitKey : () => config.YOUTUBE_API_KEY?.trim();
    this.quotaHook = options.quotaHook;
  }

  public setQuotaHook(hook: IYouTubeQuotaHook): void {
    this.quotaHook = hook;
  }

  public async request<T = unknown>(options: YouTubeRequestOptions): Promise<YouTubeResponse<T>> {
    const surface: YouTubeApiSurface = options.surface ?? 'data';
    const method = options.method ?? 'GET';
    const maxRetries = options.maxRetries ?? this.policy.maxRetries;
    const timeoutMs = options.timeoutMs ?? this.policy.timeoutMs;
    const quotaCost = options.quotaCost ?? QuotaConstants.COST_READ_LIST;

    let apiKey: string | undefined;
    if (options.useApiKey) {
      apiKey = this.apiKeyProvider();
      if (!apiKey) {
        throw new BadRequestError('YOUTUBE_API_KEY is not configured for public YouTube API requests');
      }
    } else if (!options.workspaceId || !options.channelId) {
      throw new BadRequestError(
        'workspaceId and channelId are required for OAuth-authenticated YouTube API calls',
      );
    }

    const quotaContext: YouTubeQuotaHookContext | null = options.workspaceId
      ? {
          workspaceId: options.workspaceId,
          channelId: options.channelId,
          surface,
          path: options.path,
          quotaCost,
        }
      : null;

    if (quotaContext && this.quotaHook?.beforeRequest) {
      await this.quotaHook.beforeRequest(quotaContext);
    }

    const url = buildRequestUrl(surface, options.path, options.query, apiKey);
    let attempts = 0;
    let forceTokenRefresh = false;
    let hasAttemptedTokenRefresh = false;

    for (let retry = 0; retry <= maxRetries; retry += 1) {
      attempts += 1;
      const headers = new Headers(options.headers);

      if (!options.useApiKey && options.workspaceId && options.channelId) {
        const tokenRes = await this.tokenService.getValidAccessToken(
          options.workspaceId,
          options.channelId,
          { forceRefresh: forceTokenRefresh },
        );
        forceTokenRefresh = false;
        headers.set('Authorization', `Bearer ${tokenRes.accessToken}`);
      }

      let bodyInit: RequestInit['body'] = options.rawBody;
      if (bodyInit === undefined && options.body !== undefined) {
        if (!headers.has('Content-Type')) {
          headers.set('Content-Type', 'application/json');
        }
        bodyInit = JSON.stringify(options.body);
      }

      const controller = new AbortController();
      const timeoutHandle = setTimeout(() => controller.abort(), timeoutMs);

      let response: Response;
      try {
        response = await this.fetchImpl(url, {
          method,
          headers,
          body: bodyInit,
          signal: controller.signal,
        });
      } catch (err) {
        clearTimeout(timeoutHandle);
        const isAbort = err instanceof Error && err.name === 'AbortError';
        if (retry < maxRetries) {
          const delayMs = computeBackoffWithJitterMs(
            retry,
            this.policy.baseDelayMs,
            this.policy.maxDelayMs,
          );
          logger.warn(
            { surface, path: options.path, attempt: attempts, delayMs, isAbort },
            'Transient YouTube network/timeout error; scheduling retry',
          );
          await this.sleepFn(delayMs);
          continue;
        }

        throw new YouTubeApiError(
          isAbort
            ? `YouTube API request timed out after ${timeoutMs}ms`
            : 'Failed to reach YouTube API after retries',
          isAbort ? 504 : 502,
          { endpoint: options.path, surface, attempts },
        );
      }

      clearTimeout(timeoutHandle);

      // Handle 401 Unauthorized by refreshing OAuth token once cleanly
      if (response.status === 401 && !options.useApiKey && options.workspaceId && options.channelId) {
        if (!hasAttemptedTokenRefresh) {
          hasAttemptedTokenRefresh = true;
          forceTokenRefresh = true;
          retry -= 1; // Do not consume transient retry budget on single-shot auth refresh
          continue;
        }
        await this.tokenService.handleUpstreamAuthFailure(
          options.workspaceId,
          options.channelId,
          'YouTube API rejected refreshed OAuth access token with 401 Unauthorized',
        );
      }

      const isAcceptedStatus =
        response.ok || (options.acceptedStatusCodes?.includes(response.status) ?? false);

      if (isAcceptedStatus) {
        if (quotaContext && this.quotaHook?.afterRequest) {
          await this.quotaHook.afterRequest({ ...quotaContext, status: response.status });
        }

        const parsedData = await this.parseResponseBody<T>(response, options.responseType);
        return {
          data: parsedData,
          status: response.status,
          headers: response.headers,
          attempts,
          tokenRefreshed: hasAttemptedTokenRefresh,
        };
      }

      const parsedErr = await this.parseErrorPayload(response);
      const reason = parsedErr.reason;

      if (response.status === 403 && reason && QUOTA_EXCEEDED_REASONS.has(reason)) {
        throw new QuotaExceededError(
          parsedErr.message ?? 'Upstream YouTube API daily quota exceeded',
          { upstreamStatus: 403, upstreamReason: reason, endpoint: options.path },
        );
      }

      const isTransientStatus =
        response.status === 429 ||
        response.status >= 500 ||
        (response.status === 403 && reason !== undefined && TRANSIENT_FORBIDDEN_REASONS.has(reason));

      if (isTransientStatus && retry < maxRetries) {
        const retryAfterMs = parseRetryAfterMs(
          response.headers.get('retry-after'),
          this.policy.maxDelayMs,
        );
        const delayMs =
          retryAfterMs ??
          computeBackoffWithJitterMs(retry, this.policy.baseDelayMs, this.policy.maxDelayMs);

        logger.warn(
          {
            surface,
            path: options.path,
            status: response.status,
            reason,
            attempt: attempts,
            delayMs,
          },
          'Transient YouTube API error; scheduling backoff retry',
        );
        await this.sleepFn(delayMs);
        continue;
      }

      const mappedStatus = response.status >= 500 ? 502 : response.status;
      throw new YouTubeApiError(
        parsedErr.message ?? `YouTube API returned HTTP ${response.status}`,
        mappedStatus,
        {
          upstreamStatus: response.status,
          upstreamReason: reason,
          endpoint: options.path,
          attempts,
        },
      );
    }

    throw new YouTubeApiError('YouTube API retries exhausted', 502, {
      endpoint: options.path,
      surface,
      attempts,
    });
  }

  public async get<T = unknown>(
    options: Omit<YouTubeRequestOptions, 'method'>,
  ): Promise<YouTubeResponse<T>> {
    return this.request<T>({ ...options, method: 'GET' });
  }

  public async post<T = unknown>(
    options: Omit<YouTubeRequestOptions, 'method'>,
  ): Promise<YouTubeResponse<T>> {
    return this.request<T>({ ...options, method: 'POST' });
  }

  public async put<T = unknown>(
    options: Omit<YouTubeRequestOptions, 'method'>,
  ): Promise<YouTubeResponse<T>> {
    return this.request<T>({ ...options, method: 'PUT' });
  }

  public async delete<T = unknown>(
    options: Omit<YouTubeRequestOptions, 'method'>,
  ): Promise<YouTubeResponse<T>> {
    return this.request<T>({ ...options, method: 'DELETE' });
  }

  private async parseResponseBody<T>(
    response: Response,
    responseType: YouTubeRequestOptions['responseType'] = 'json',
  ): Promise<T> {
    if (responseType === 'raw') {
      return response as unknown as T;
    }
    if (response.status === 204 || response.status === 308) {
      return undefined as T;
    }
    if (responseType === 'text') {
      return (await response.text()) as unknown as T;
    }

    const text = await response.text();
    if (!text) {
      return {} as T;
    }
    try {
      return JSON.parse(text) as T;
    } catch {
      return text as unknown as T;
    }
  }

  private async parseErrorPayload(
    response: Response,
  ): Promise<{ message?: string; reason?: string }> {
    try {
      const json = (await response.json()) as RawGoogleApiErrorBody;
      const reason = json.error?.errors?.[0]?.reason;
      const message = json.error?.message;
      return { message, reason };
    } catch {
      return {};
    }
  }
}

export const youTubeClientService = new YouTubeClientService();
