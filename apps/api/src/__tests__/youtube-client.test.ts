import { describe, it, expect } from 'vitest';
import { QuotaConstants } from '@yt-studio/shared';
import {
  OAuthTokenRevokedError,
  QuotaExceededError,
  YouTubeApiError,
} from '../errors/app-error.js';
import {
  type AccessTokenResolution,
  type IChannelTokenService,
} from '../services/channel-token.service.js';
import {
  YouTubeClientService,
  type FetchLike,
  type IYouTubeQuotaHook,
} from '../services/youtube-client.service.js';

class StubChannelTokenService implements IChannelTokenService {
  public calls: Array<{ workspaceId: string; channelId: string; forceRefresh?: boolean }> = [];
  public authFailures = 0;
  public nextTokens: string[] = ['ya29.initial-token'];
  public throwRevokedOnRefresh = false;

  public async getValidAccessToken(
    workspaceId: string,
    channelId: string,
    options: { forceRefresh?: boolean } = {},
  ): Promise<AccessTokenResolution> {
    this.calls.push({ workspaceId, channelId, forceRefresh: options.forceRefresh });

    if (options.forceRefresh && this.throwRevokedOnRefresh) {
      throw new OAuthTokenRevokedError('Refresh token revoked upstream');
    }

    const token =
      options.forceRefresh && this.nextTokens.length > 1
        ? this.nextTokens[1]!
        : this.nextTokens[0]!;

    return {
      accessToken: token,
      expiresAt: new Date(Date.now() + 3600_000),
      refreshed: Boolean(options.forceRefresh),
    };
  }

  public async handleUpstreamAuthFailure(): Promise<never> {
    this.authFailures += 1;
    throw new OAuthTokenRevokedError('Authorization rejected repeatedly');
  }

  public async revokeChannelTokens() {
    return { upstreamRevoked: true };
  }
}

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

describe('Phase 31: YouTube Client Wrapper with Retries', () => {
  it('executes OAuth-authenticated Data API v3 calls, invokes quota hooks, and supports API-key fallback', async () => {
    const tokenStub = new StubChannelTokenService();
    const recordedUrls: string[] = [];
    const recordedAuth: Array<string | null> = [];
    const hookEvents: string[] = [];

    const quotaHook: IYouTubeQuotaHook = {
      beforeRequest: async (ctx) => {
        hookEvents.push(`before:${ctx.quotaCost}`);
      },
      afterRequest: async (ctx) => {
        hookEvents.push(`after:${ctx.status}:${ctx.quotaCost}`);
      },
    };

    const fetchFn: FetchLike = async (input, init) => {
      recordedUrls.push(String(input));
      recordedAuth.push(new Headers(init?.headers).get('Authorization'));
      return jsonResponse({ items: [{ id: 'UC123' }] }, 200);
    };

    const client = new YouTubeClientService(tokenStub, {
      fetchFn,
      sleepFn: async () => {},
      apiKey: 'AIzaTestKey123',
      quotaHook,
    });

    const oauthRes = await client.get<{ items: Array<{ id: string }> }>({
      path: '/channels',
      query: { part: 'snippet', mine: true },
      workspaceId: 'ws-1',
      channelId: 'ch-1',
      quotaCost: QuotaConstants.COST_READ_LIST,
    });

    expect(oauthRes.status).toBe(200);
    expect(oauthRes.attempts).toBe(1);
    expect(oauthRes.data.items[0]!.id).toBe('UC123');
    expect(recordedUrls[0]).toBe('https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true');
    expect(recordedAuth[0]).toBe('Bearer ya29.initial-token');
    expect(hookEvents).toEqual(['before:1', 'after:200:1']);

    // API key mode skips OAuth token service
    const publicRes = await client.get({
      surface: 'analytics',
      path: '/reports',
      query: { metrics: 'views' },
      useApiKey: true,
    });
    expect(publicRes.status).toBe(200);
    expect(recordedUrls[1]).toBe('https://youtubeanalytics.googleapis.com/v2/reports?metrics=views&key=AIzaTestKey123');
    expect(recordedAuth[1]).toBeNull();
  });

  it('retries transient 429 Retry-After and 503 responses with backoff until recovery', async () => {
    const tokenStub = new StubChannelTokenService();
    const sleeps: number[] = [];
    let callCount = 0;

    const fetchFn: FetchLike = async () => {
      callCount += 1;
      if (callCount === 1) {
        return jsonResponse({ error: { message: 'Rate limited' } }, 429, { 'Retry-After': '2' });
      }
      if (callCount === 2) {
        return jsonResponse({ error: { message: 'Service temporarily unavailable' } }, 503);
      }
      return jsonResponse({ id: 'video-uploaded-1' }, 200);
    };

    const client = new YouTubeClientService(tokenStub, {
      fetchFn,
      sleepFn: async (ms) => {
        sleeps.push(ms);
      },
      retryPolicy: { maxRetries: 3, baseDelayMs: 100, maxDelayMs: 5000, timeoutMs: 2000 },
    });

    const res = await client.post<{ id: string }>({
      surface: 'upload',
      path: '/videos',
      body: { snippet: { title: 'Test' } },
      workspaceId: 'ws-1',
      channelId: 'ch-1',
    });

    expect(res.data.id).toBe('video-uploaded-1');
    expect(res.attempts).toBe(3);
    expect(sleeps[0]).toBe(2000); // Respected Retry-After: 2 seconds
    expect(sleeps[1]).toBeGreaterThanOrEqual(100);
  });

  it('refreshes OAuth token cleanly on 401 and stops immediately if refresh detects revoked grant', async () => {
    const tokenStub = new StubChannelTokenService();
    tokenStub.nextTokens = ['ya29.stale-token', 'ya29.fresh-token'];
    const authHeadersSeen: string[] = [];

    const fetchFn: FetchLike = async (_url, init) => {
      const auth = new Headers(init?.headers).get('Authorization') ?? '';
      authHeadersSeen.push(auth);
      if (auth === 'Bearer ya29.stale-token') {
        return jsonResponse({ error: { message: 'Invalid Credentials' } }, 401);
      }
      return jsonResponse({ items: [] }, 200);
    };

    const client = new YouTubeClientService(tokenStub, {
      fetchFn,
      sleepFn: async () => {},
    });

    const res = await client.get({
      path: '/playlists',
      workspaceId: 'ws-1',
      channelId: 'ch-1',
    });

    expect(res.status).toBe(200);
    expect(res.tokenRefreshed).toBe(true);
    expect(authHeadersSeen).toEqual(['Bearer ya29.stale-token', 'Bearer ya29.fresh-token']);
    expect(tokenStub.calls).toEqual([
      { workspaceId: 'ws-1', channelId: 'ch-1', forceRefresh: false },
      { workspaceId: 'ws-1', channelId: 'ch-1', forceRefresh: true },
    ]);

    // When forced refresh fails with OAuthTokenRevokedError, client throws immediately without retrying
    const revokedStub = new StubChannelTokenService();
    revokedStub.throwRevokedOnRefresh = true;
    const revokedClient = new YouTubeClientService(revokedStub, {
      fetchFn: async () => jsonResponse({ error: { message: 'Invalid Credentials' } }, 401),
      sleepFn: async () => {},
    });

    await expect(
      revokedClient.get({ path: '/channels', workspaceId: 'ws-1', channelId: 'ch-1' }),
    ).rejects.toThrowError(OAuthTokenRevokedError);
  });

  it('does not retry 403 quotaExceeded or 404 errors, and retries aborted timeouts up to maxRetries', async () => {
    const tokenStub = new StubChannelTokenService();
    let quotaCalls = 0;

    const quotaClient = new YouTubeClientService(tokenStub, {
      fetchFn: async () => {
        quotaCalls += 1;
        return jsonResponse(
          {
            error: {
              code: 403,
              message: 'The request cannot be completed because you have exceeded your quota.',
              errors: [{ reason: 'quotaExceeded', domain: 'youtube.quota' }],
            },
          },
          403,
        );
      },
      sleepFn: async () => {},
    });

    await expect(
      quotaClient.get({ path: '/videos', workspaceId: 'ws-1', channelId: 'ch-1' }),
    ).rejects.toThrowError(QuotaExceededError);
    expect(quotaCalls).toBe(1);

    // 404 Not Found is mapped immediately to YouTubeApiError with 404 without retrying
    let notFoundCalls = 0;
    const notFoundClient = new YouTubeClientService(tokenStub, {
      fetchFn: async () => {
        notFoundCalls += 1;
        return jsonResponse(
          {
            error: {
              code: 404,
              message: 'Video not found',
              errors: [{ reason: 'videoNotFound' }],
            },
          },
          404,
        );
      },
      sleepFn: async () => {},
    });

    await expect(
      notFoundClient.get({ path: '/videos', workspaceId: 'ws-1', channelId: 'ch-1' }),
    ).rejects.toThrowError(YouTubeApiError);
    expect(notFoundCalls).toBe(1);

    // Hung fetch triggers AbortController timeout and retries cleanly
    let timeoutCalls = 0;
    const timeoutClient = new YouTubeClientService(tokenStub, {
      fetchFn: async (_url, init) =>
        new Promise((_resolve, reject) => {
          timeoutCalls += 1;
          init?.signal?.addEventListener('abort', () => {
            const abortErr = new Error('The operation was aborted');
            abortErr.name = 'AbortError';
            reject(abortErr);
          });
        }),
      sleepFn: async () => {},
      retryPolicy: { maxRetries: 1, baseDelayMs: 5, maxDelayMs: 10, timeoutMs: 20 },
    });

    await expect(
      timeoutClient.get({ path: '/channels', workspaceId: 'ws-1', channelId: 'ch-1' }),
    ).rejects.toThrowError(/timed out/i);
    expect(timeoutCalls).toBe(2);
  });
});
