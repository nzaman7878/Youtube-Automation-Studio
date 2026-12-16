import { describe, expect, it, vi } from 'vitest';
import { PrivacyStatus, UserRole, VideoPipelineStatus } from '@yt-studio/shared';
import { RemoteHttpMCPKeyVerifier, authorizeMCPTool } from '../auth.js';
import { HttpStudioMCPBackendClient, InMemoryStudioMCPBackendClient } from '../tools.js';

describe('@yt-studio/mcp-server remote HTTP auth & backend adapters', () => {
  it('verifies workspace API keys remotely via RemoteHttpMCPKeyVerifier', async () => {
    const okVerifier = new RemoteHttpMCPKeyVerifier({
      apiBaseUrl: 'http://localhost:4000/',
      fetchImpl: vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            data: {
              keyId: 'k-1',
              keyPrefix: 'ytk_live_abc',
              workspaceId: 'ws-1',
              role: UserRole.EDITOR,
              scopes: ['videos:read', 'videos:write'],
              actorUserId: 'usr-1',
            },
          }),
          { status: 200 },
        ),
      ) as unknown as typeof fetch,
    });

    await expect(okVerifier.verifyApiKey('   ')).resolves.toMatchObject({
      authenticated: false,
      code: 'MISSING_KEY',
    });

    await expect(okVerifier.verifyApiKey('ytk_live_valid')).resolves.toMatchObject({
      authenticated: true,
      context: { workspaceId: 'ws-1', role: UserRole.EDITOR, actorUserId: 'usr-1' },
    });

    const unauthVerifier = new RemoteHttpMCPKeyVerifier({
      apiBaseUrl: 'http://localhost:4000',
      fetchImpl: vi.fn().mockResolvedValue(new Response('{}', { status: 401 })) as unknown as typeof fetch,
    });
    await expect(unauthVerifier.verifyApiKey('ytk_live_bad')).resolves.toMatchObject({
      authenticated: false,
      code: 'INVALID_KEY',
    });

    const serverErrVerifier = new RemoteHttpMCPKeyVerifier({
      apiBaseUrl: 'http://localhost:4000',
      fetchImpl: vi.fn().mockResolvedValue(new Response('{}', { status: 503 })) as unknown as typeof fetch,
    });
    await expect(serverErrVerifier.verifyApiKey('ytk_live_err')).resolves.toMatchObject({
      authenticated: false,
      code: 'INVALID_KEY',
    });

    const malformedVerifier = new RemoteHttpMCPKeyVerifier({
      apiBaseUrl: 'http://localhost:4000',
      fetchImpl: vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: {} }), { status: 200 })) as unknown as typeof fetch,
    });
    await expect(malformedVerifier.verifyApiKey('ytk_live_mal')).resolves.toMatchObject({
      authenticated: false,
      code: 'INVALID_KEY',
    });

    const netErrVerifier = new RemoteHttpMCPKeyVerifier({
      apiBaseUrl: 'http://localhost:4000',
      fetchImpl: vi.fn().mockRejectedValue(new Error('offline')) as unknown as typeof fetch,
    });
    await expect(netErrVerifier.verifyApiKey('ytk_live_net')).resolves.toMatchObject({
      authenticated: false,
      code: 'INVALID_KEY',
    });
  });

  it('rejects tools when RBAC role satisfies minimum but required scopes are missing', () => {
    const authRes = authorizeMCPTool(
      {
        keyId: 'k1',
        keyPrefix: 'ytk_live_1',
        workspaceId: 'ws-1',
        role: UserRole.OWNER,
        scopes: ['mcp:read'],
      },
      {
        minimumRole: UserRole.EDITOR,
        requiredScopes: ['videos:write'],
      },
    );
    expect(authRes).toEqual({
      authorized: false,
      reason: 'API key missing required scope(s): videos:write',
    });
  });

  it('forwards MCP tool calls to @yt-studio/api via HttpStudioMCPBackendClient and surfaces backend errors', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('/videos?')) {
        return new Response(
          JSON.stringify({ data: { videos: [], total: 0, page: 1, limit: 10 } }),
          { status: 200 },
        );
      }
      if (url.includes('/analytics/channel')) {
        return new Response(JSON.stringify({ data: { views: 1200 } }), { status: 200 });
      }
      if (url.includes('/ai/scripts')) {
        return new Response(JSON.stringify({ data: { title: 'Script' } }), { status: 200 });
      }
      if (url.includes('/metadata')) {
        return new Response(JSON.stringify({ data: { updated: true } }), { status: 200 });
      }
      return new Response(JSON.stringify({ data: { scheduled: true } }), { status: 200 });
    });

    const client = new HttpStudioMCPBackendClient({
      apiBaseUrl: 'http://localhost:4000/',
      apiKey: 'ytk_live_123',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    const auth = {
      keyId: 'k1',
      keyPrefix: 'ytk_live_1',
      workspaceId: 'ws-1',
      role: UserRole.EDITOR,
      scopes: ['videos:read', 'videos:write'] as ('videos:read' | 'videos:write')[],
    };

    await expect(
      client.listVideos(auth, { page: 1, limit: 10, channelId: 'ch-1', search: 'demo' }),
    ).resolves.toEqual({ videos: [], total: 0, page: 1, limit: 10 });
    await expect(
      client.getChannelAnalytics(auth, { channelId: 'ch-1', window: '28D' }),
    ).resolves.toEqual({ views: 1200 });
    await expect(
      client.draftVideoScript(auth, {
        channelId: 'ch-1',
        topic: 'MCP',
        tone: 'EDUCATIONAL',
        targetDurationMinutes: 8,
      }),
    ).resolves.toEqual({ title: 'Script' });
    await expect(
      client.updateVideoMetadata(auth, { videoId: 'vid-1', title: 'Updated', syncToYouTube: false }),
    ).resolves.toEqual({ updated: true });
    await expect(
      client.schedulePublish(auth, {
        videoId: 'vid-1',
        scheduledPublishTime: new Date('2027-01-01T12:00:00.000Z'),
        syncToYouTube: false,
      }),
    ).resolves.toEqual({ scheduled: true });

    const errorClient = new HttpStudioMCPBackendClient({
      apiBaseUrl: 'http://localhost:4000',
      fetchImpl: vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { message: 'Quota circuit breaker active' } }), {
          status: 429,
        }),
      ) as unknown as typeof fetch,
    });
    await expect(errorClient.listVideos(auth, { page: 1, limit: 10 })).rejects.toThrow(
      'Quota circuit breaker active',
    );

    const memBackend = new InMemoryStudioMCPBackendClient();
    memBackend.videos = [
      {
        workspaceId: 'ws-1',
        videoId: 'vid-1',
        channelId: 'ch-1',
        title: 'MCP Server Deep Dive',
        description: 'Architecture walkthrough',
        categoryId: '28',
        tags: ['mcp'],
        status: VideoPipelineStatus.SCRIPTING,
        privacyStatus: PrivacyStatus.PRIVATE,
        views: 5000,
        likes: 300,
      },
    ];
    memBackend.workspaceQuotaUsagePercent.set('ws-1', 90);
    const listRes = await memBackend.listVideos(auth, {
      channelId: 'ch-1',
      status: VideoPipelineStatus.SCRIPTING,
      privacyStatus: PrivacyStatus.PRIVATE,
      search: 'mcp',
      page: 1,
      limit: 10,
    });
    expect(listRes.total).toBe(1);
    await expect(
      memBackend.getChannelAnalytics(auth, { channelId: 'ch-1', window: '90D' }),
    ).resolves.toMatchObject({ window: '90D', videoCount: 1 });
    await expect(
      memBackend.draftVideoScript(auth, {
        channelId: 'ch-1',
        topic: 'Script Branch Check',
        tone: 'ANALYTICAL',
        targetDurationMinutes: 10,
        videoId: 'missing-vid',
      }),
    ).rejects.toThrow('Video missing-vid not found in workspace');
    await expect(
      memBackend.updateVideoMetadata(auth, { videoId: 'missing-vid', syncToYouTube: false }),
    ).rejects.toThrow('Video missing-vid not found in workspace');
    await expect(
      memBackend.schedulePublish(auth, {
        videoId: 'missing-vid',
        scheduledPublishTime: new Date('2027-01-01T00:00:00Z'),
        syncToYouTube: false,
      }),
    ).rejects.toThrow('Video missing-vid not found in workspace');
  });
});
