import { config } from '../config.js';
import { BadRequestError } from '../errors/app-error.js';

const DEV_N8N_ENCRYPTION_DEFAULT = 'dev_n8n_encryption_key_min_32_chars_key';
const DEV_N8N_WEBHOOK_SECRET_DEFAULT = 'dev_n8n_webhook_hmac_secret_min_32_ch';
const DEV_N8N_BASIC_PASS_DEFAULT = 'admin_n8n_secret_789';
const PLACEHOLDER_API_KEY = 'n8n_internal_api_key_placeholder';

export type N8nFetchFn = (
  input: string | URL | globalThis.Request,
  init?: globalThis.RequestInit,
) => Promise<globalThis.Response>;

export interface N8nClientOptions {
  apiBaseUrl?: string;
  webhookUrl?: string;
  apiKey?: string;
  webhookSecret?: string;
  encryptionKey?: string;
  basicAuthActive?: boolean;
  basicAuthPassword?: string;
  timeoutMs?: number;
  fetchImpl?: N8nFetchFn;
}

export interface N8nSecurityPosture {
  configured: boolean;
  apiBaseUrl: string;
  webhookUrl: string;
  timeoutMs: number;
  authModes: {
    apiKeyConfigured: boolean;
    basicAuthActive: boolean;
    webhookSecretConfigured: boolean;
    encryptionKeyConfigured: boolean;
    usingDevDefaults: boolean;
  };
}

export interface N8nHealthCheckResult {
  status: 'healthy' | 'unconfigured' | 'unauthorized' | 'unreachable' | 'degraded';
  livenessOk: boolean;
  apiKeyVerified: boolean;
  latencyMs: number;
  statusCode?: number;
  error?: string;
}

/**
 * Validates and normalizes an n8n base URL, rejecting non-HTTP protocols or embedded credentials.
 */
export function normalizeN8nBaseUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new BadRequestError('Invalid n8n base URL');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new BadRequestError('n8n base URL must use http:// or https://');
  }

  if (parsed.username || parsed.password) {
    throw new BadRequestError(
      'n8n base URL must not embed basic-auth credentials in the URL string',
    );
  }

  const normalizedPath = parsed.pathname.replace(/\/+$/, '');
  return `${parsed.origin}${normalizedPath}`;
}

function isRealApiKey(apiKey?: string): boolean {
  if (!apiKey) return false;
  const trimmed = apiKey.trim();
  return trimmed.length >= 16 && trimmed !== PLACEHOLDER_API_KEY;
}

/**
 * Authenticated, SSRF-guarded HTTP client and security posture inspector for the self-hosted n8n engine.
 */
export class N8nClientService {
  private readonly apiBaseUrl: string;
  private readonly webhookUrl: string;
  private readonly apiKey?: string;
  private readonly webhookSecret: string;
  private readonly encryptionKey: string;
  private readonly basicAuthActive: boolean;
  private readonly basicAuthPassword: string;
  private readonly timeoutMs: number;
  private readonly fetchFn: N8nFetchFn;

  constructor(options?: N8nClientOptions) {
    this.apiBaseUrl = normalizeN8nBaseUrl(
      options?.apiBaseUrl ?? config.N8N_API_BASE_URL,
    );
    this.webhookUrl = normalizeN8nBaseUrl(
      options?.webhookUrl ?? config.N8N_WEBHOOK_URL,
    );
    this.apiKey = options?.apiKey ?? config.N8N_API_KEY;
    this.webhookSecret = options?.webhookSecret ?? config.N8N_WEBHOOK_SECRET;
    this.encryptionKey = options?.encryptionKey ?? config.N8N_ENCRYPTION_KEY;
    this.basicAuthActive =
      options?.basicAuthActive ?? config.N8N_BASIC_AUTH_ACTIVE;
    this.basicAuthPassword =
      options?.basicAuthPassword ?? config.N8N_BASIC_AUTH_PASSWORD;
    this.timeoutMs = options?.timeoutMs ?? config.N8N_REQUEST_TIMEOUT_MS;
    this.fetchFn =
      options?.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  }

  public isConfigured(): boolean {
    return isRealApiKey(this.apiKey);
  }

  public getWebhookSecret(): string {
    return this.webhookSecret;
  }

  /**
   * Dispatches a signed webhook POST to `{webhookUrl}/{relativePath}` using configured timeout & fetch transport.
   */
  public async postWebhook(
    relativePath: string,
    body: unknown,
    headers: Record<string, string>,
  ): Promise<{ ok: boolean; status: number; latencyMs: number; responseText: string }> {
    const cleanPath = relativePath.trim().replace(/^\/+/, '');
    if (!cleanPath || cleanPath.includes('://') || cleanPath.includes('..')) {
      throw new BadRequestError('Invalid relative n8n webhook path');
    }

    const requestHeaders: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...headers,
    };

    if (this.isConfigured() && this.apiKey) {
      requestHeaders['X-N8N-API-KEY'] = this.apiKey.trim();
    }

    const targetUrl = `${this.webhookUrl}/${cleanPath}`;
    const startedAt = Date.now();
    const serialized = typeof body === 'string' ? body : JSON.stringify(body);
    const response = await this.fetchFn(targetUrl, {
      method: 'POST',
      headers: requestHeaders,
      body: serialized,
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    const responseText = (await response.text()).slice(0, 500);
    return {
      ok: response.ok,
      status: response.status,
      latencyMs: Math.max(0, Date.now() - startedAt),
      responseText,
    };
  }

  /**
   * Returns redacted n8n auth and deployment hardening metadata (never exposing raw secrets).
   */
  public getSecurityPosture(): N8nSecurityPosture {
    const apiKeyConfigured = this.isConfigured();
    const webhookSecretConfigured =
      Boolean(this.webhookSecret) &&
      this.webhookSecret.trim().length >= 16;
    const encryptionKeyConfigured =
      Boolean(this.encryptionKey) &&
      this.encryptionKey.trim().length >= 16;

    const usingDevDefaults =
      !apiKeyConfigured ||
      this.encryptionKey === DEV_N8N_ENCRYPTION_DEFAULT ||
      this.webhookSecret === DEV_N8N_WEBHOOK_SECRET_DEFAULT ||
      (this.basicAuthActive && this.basicAuthPassword === DEV_N8N_BASIC_PASS_DEFAULT);

    return {
      configured: apiKeyConfigured,
      apiBaseUrl: this.apiBaseUrl,
      webhookUrl: this.webhookUrl,
      timeoutMs: this.timeoutMs,
      authModes: {
        apiKeyConfigured,
        basicAuthActive: this.basicAuthActive,
        webhookSecretConfigured,
        encryptionKeyConfigured,
        usingDevDefaults,
      },
    };
  }

  /**
   * Executes a path-restricted request against the configured n8n instance with `X-N8N-API-KEY` header injection.
   */
  public async request<T = unknown>(
    path: string,
    init?: {
      method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
      body?: unknown;
      headers?: Record<string, string>;
      requireApiKey?: boolean;
    },
  ): Promise<{ ok: boolean; status: number; data?: T; errorText?: string }> {
    if (!path.startsWith('/') || path.startsWith('//') || path.includes('://')) {
      throw new BadRequestError('n8n client requires a relative API path starting with /');
    }

    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...(init?.headers ?? {}),
    };

    if (init?.body !== undefined && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }

    if (this.isConfigured() && this.apiKey) {
      headers['X-N8N-API-KEY'] = this.apiKey.trim();
    } else if (init?.requireApiKey) {
      return {
        ok: false,
        status: 401,
        errorText: 'N8N_API_KEY is not configured or uses placeholder value',
      };
    }

    const targetUrl = `${this.apiBaseUrl}${path}`;
    const response = await this.fetchFn(targetUrl, {
      method: init?.method ?? 'GET',
      headers,
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    const rawText = await response.text();
    let parsedData: T | undefined;
    if (rawText) {
      try {
        parsedData = JSON.parse(rawText) as T;
      } catch {
        // Non-JSON health response
      }
    }

    return {
      ok: response.ok,
      status: response.status,
      ...(parsedData !== undefined ? { data: parsedData } : {}),
      ...(!response.ok ? { errorText: rawText.slice(0, 300) } : {}),
    };
  }

  /**
   * Verifies n8n container liveness (`/healthz`) and API key authorization (`/api/v1/workflows?limit=1`).
   */
  public async checkHealth(): Promise<N8nHealthCheckResult> {
    const startedAt = Date.now();
    try {
      const liveness = await this.request('/healthz');
      if (!liveness.ok) {
        return {
          status: 'degraded',
          livenessOk: false,
          apiKeyVerified: false,
          latencyMs: Date.now() - startedAt,
          statusCode: liveness.status,
          error: liveness.errorText ?? `n8n /healthz returned HTTP ${liveness.status}`,
        };
      }

      if (!this.isConfigured()) {
        return {
          status: 'unconfigured',
          livenessOk: true,
          apiKeyVerified: false,
          latencyMs: Date.now() - startedAt,
          statusCode: liveness.status,
        };
      }

      const apiProbe = await this.request('/api/v1/workflows?limit=1', {
        requireApiKey: true,
      });

      if (apiProbe.status === 401 || apiProbe.status === 403) {
        return {
          status: 'unauthorized',
          livenessOk: true,
          apiKeyVerified: false,
          latencyMs: Date.now() - startedAt,
          statusCode: apiProbe.status,
          error: 'n8n rejected X-N8N-API-KEY credential',
        };
      }

      if (!apiProbe.ok) {
        return {
          status: 'degraded',
          livenessOk: true,
          apiKeyVerified: false,
          latencyMs: Date.now() - startedAt,
          statusCode: apiProbe.status,
          error: apiProbe.errorText ?? `n8n API probe returned HTTP ${apiProbe.status}`,
        };
      }

      return {
        status: 'healthy',
        livenessOk: true,
        apiKeyVerified: true,
        latencyMs: Date.now() - startedAt,
        statusCode: apiProbe.status,
      };
    } catch (err) {
      return {
        status: 'unreachable',
        livenessOk: false,
        apiKeyVerified: false,
        latencyMs: Date.now() - startedAt,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}

export const n8nClientService = new N8nClientService();
