import { describe, expect, it, vi } from 'vitest';
import {
  PrivacyStatus,
  UserRole,
  VideoPipelineStatus,
} from '@yt-studio/shared';
import {
  createStudioMCPServer,
  HttpStudioMCPBackendClient,
  InMemoryMCPKeyStore,
  InMemoryStudioMCPBackendClient,
  MCP_JSONRPC_ERROR,
  MCP_PROTOCOL_VERSION,
} from '../index.js';

describe('Phase 96: Studio MCP Tools (list_videos, get_channel_analytics, draft_video_script, update_video_metadata, schedule_publish)', () => {
  function setupFixture() {
    const keyStore = new InMemoryMCPKeyStore();
    keyStore.registerPlaintextKey({
      keyId: 'key-editor',
      plaintextKey: 'ytk_live_editor_token_96',
      workspaceId: 'ws-96',
      role: UserRole.EDITOR,
      scopes: ['mcp:read', 'videos:read', 'videos:write', 'analytics:read'],
    });
    keyStore.registerPlaintextKey({
      keyId: 'key-viewer',
      plaintextKey: 'ytk_live_viewer_token_96',
      workspaceId: 'ws-96',
      role: UserRole.VIEWER,
      scopes: ['mcp:read', 'videos:read', 'analytics:read'],
    });

    const backend = new InMemoryStudioMCPBackendClient();
    backend.videos.push(
      {
        videoId: 'vid-1',
        workspaceId: 'ws-96',
        channelId: 'ch-1',
        title: 'YouTube Quota Circuit Breaker Architecture',
        description: 'Production resilience guide',
        tags: ['youtube', 'architecture'],
        categoryId: '28',
        privacyStatus: PrivacyStatus.PRIVATE,
        status: VideoPipelineStatus.SEO_REVIEW,
        views: 150000,
        likes: 7500,
      },
      {
        videoId: 'vid-2',
        workspaceId: 'ws-96',
        channelId: 'ch-2',
        title: '60s n8n HMAC Webhook Tip',
        description: 'Fast short-form automation',
        tags: ['n8n', 'shorts'],
        categoryId: '28',
        privacyStatus: PrivacyStatus.PUBLIC,
        status: VideoPipelineStatus.PUBLISHED,
        views: 250000,
        likes: 15000,
      },
      {
        videoId: 'vid-foreign',
        workspaceId: 'ws-foreign',
        channelId: 'ch-foreign',
        title: 'Secret Foreign Tenant Video',
        description: 'Should never leak to ws-96',
        tags: ['secret'],
        categoryId: '27',
        privacyStatus: PrivacyStatus.PRIVATE,
        status: VideoPipelineStatus.IDEA,
        views: 999999,
        likes: 99999,
      },
    );

    const server = createStudioMCPServer({
      verifier: keyStore,
      backend,
    });

    return { keyStore, backend, server };
  }

  it('lists workspace-scoped videos, computes channel analytics across windows, and blocks foreign tenant leaks', async () => {
    const { server } = setupFixture();

    await server.handleMessage({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: MCP_PROTOCOL_VERSION,
        auth: { apiKey: 'ytk_live_viewer_token_96' },
      },
    });

    const listToolsRes = await server.handleMessage({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/list',
    });
    expect(listToolsRes).toMatchObject({
      id: 2,
      result: {
        tools: [
          { name: 'workspace_whoami' },
          { name: 'list_videos' },
          { name: 'get_channel_analytics' },
        ],
      },
    });

    const listVideosRes = await server.handleMessage({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'list_videos',
        arguments: { status: VideoPipelineStatus.SEO_REVIEW },
      },
    });
    expect(listVideosRes).toMatchObject({
      id: 3,
      result: {
        structuredContent: {
          total: 1,
          videos: [{ videoId: 'vid-1' }],
        },
      },
    });

    const analyticsRes = await server.handleMessage({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: {
        name: 'get_channel_analytics',
        arguments: { channelId: 'ch-1', window: '7D' },
      },
    });
    expect(analyticsRes).toMatchObject({
      id: 4,
      result: {
        structuredContent: {
          workspaceId: 'ws-96',
          channelId: 'ch-1',
          window: '7D',
          kpis: {
            totalViews: 42000,
          },
        },
      },
    });

    // Viewer cannot call write tools
    const forbiddenDraft = await server.handleMessage({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: {
        name: 'draft_video_script',
        arguments: { channelId: 'ch-1', topic: 'MCP Security' },
      },
    });
    expect(forbiddenDraft).toMatchObject({
      id: 5,
      error: { code: MCP_JSONRPC_ERROR.FORBIDDEN },
    });
  });

  it('drafts scripts, enforces YouTube metadata constraints + quota circuit breaker, and schedules publish', async () => {
    const { backend, server } = setupFixture();

    await server.handleMessage({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: MCP_PROTOCOL_VERSION,
        auth: { apiKey: 'ytk_live_editor_token_96' },
      },
    });

    const draftRes = await server.handleMessage({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: {
        name: 'draft_video_script',
        arguments: {
          channelId: 'ch-1',
          topic: 'Production MCP Servers',
          tone: 'ANALYTICAL',
          targetDurationMinutes: 10,
        },
      },
    });
    expect(draftRes).toMatchObject({
      id: 2,
      result: {
        structuredContent: {
          topic: 'Production MCP Servers',
          tone: 'ANALYTICAL',
          sections: expect.any(Array),
          estimatedDurationSeconds: expect.any(Number),
        },
      },
    });

    // Rejects >100-char YouTube title with INVALID_PARAMS (-32602)
    const invalidTitle = await server.handleMessage({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'update_video_metadata',
        arguments: {
          videoId: 'vid-1',
          title: 'X'.repeat(101),
        },
      },
    });
    expect(invalidTitle).toMatchObject({
      id: 3,
      error: { code: MCP_JSONRPC_ERROR.INVALID_PARAMS },
    });

    // Valid metadata patch updates cached record cleanly
    const patchRes = await server.handleMessage({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: {
        name: 'update_video_metadata',
        arguments: {
          videoId: 'vid-1',
          title: 'Updated Quota Guide',
          tags: ['youtube', 'quota', 'mcp'],
          syncToYouTube: true,
        },
      },
    });
    expect(patchRes).toMatchObject({
      id: 4,
      result: {
        structuredContent: {
          updated: true,
          quotaCost: 50,
          video: { title: 'Updated Quota Guide' },
        },
      },
    });

    // Schedule publish succeeds
    const schedRes = await server.handleMessage({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: {
        name: 'schedule_publish',
        arguments: {
          videoId: 'vid-1',
          scheduledPublishTime: '2026-12-20T16:00:00.000Z',
          syncToYouTube: true,
        },
      },
    });
    expect(schedRes).toMatchObject({
      id: 5,
      result: {
        structuredContent: {
          scheduled: true,
          videoId: 'vid-1',
          status: VideoPipelineStatus.SCHEDULED,
          scheduledPublishTime: '2026-12-20T16:00:00.000Z',
        },
      },
    });

    // Circuit breaker at >=85% blocks further synced mutations cleanly
    backend.workspaceQuotaUsagePercent.set('ws-96', 90);
    const blockedRes = await server.handleMessage({
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: {
        name: 'update_video_metadata',
        arguments: {
          videoId: 'vid-1',
          title: 'Should Block When Circuit Open',
          syncToYouTube: true,
        },
      },
    });
    expect(blockedRes).toMatchObject({
      id: 6,
      error: {
        code: MCP_JSONRPC_ERROR.INTERNAL_ERROR,
        message: expect.stringMatching(/circuit breaker/i),
      },
    });
  });

  it('forwards HTTP REST calls cleanly from HttpStudioMCPBackendClient', async () => {
    const calls: { url: string; method?: string; headers?: Record<string, string> }[] = [];
    const mockFetch = vi.fn<typeof fetch>(async (input, init) => {
      calls.push({
        url: String(input),
        method: init?.method,
        headers: init?.headers as Record<string, string>,
      });
      return new Response(
        JSON.stringify({
          success: true,
          data: { videos: [], total: 0, page: 1, limit: 20 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });

    const httpBackend = new HttpStudioMCPBackendClient({
      apiBaseUrl: 'http://localhost:4000/',
      apiKey: 'ytk_live_http_test',
      fetchImpl: mockFetch,
    });

    await httpBackend.listVideos(
      {
        keyId: 'k1',
        keyPrefix: 'ytk_live_http_',
        workspaceId: 'ws-http',
        role: UserRole.EDITOR,
        scopes: ['videos:read'],
      },
      { page: 1, limit: 10, status: VideoPipelineStatus.SCHEDULED },
    );

    expect(calls[0]?.url).toBe(
      'http://localhost:4000/api/v1/videos?status=SCHEDULED&page=1&limit=10',
    );
    expect(calls[0]?.headers?.['x-workspace-id']).toBe('ws-http');
    expect(calls[0]?.headers?.['authorization']).toBe('Bearer ytk_live_http_test');
  });
});
