import { describe, expect, it, vi } from 'vitest';
import {
  N8N_WEBHOOK_HEADERS,
  signWebhookPayload,
} from '@yt-studio/shared';
import {
  YT_STUDIO_N8N_CUSTOM_EXTENSION_MANIFEST,
  YtStudioAction,
  YtStudioApi,
  YtStudioTrigger,
  buildPlatformRequestSpec,
  sanitizePlatformBaseUrl,
  type IExecuteFunctions,
  type IWebhookFunctions,
  type N8nHttpRequestOptions,
} from '../index.js';

describe('Phase 71: Custom n8n nodes & credentials (@yt-studio/n8n-nodes)', () => {
  it('exports valid n8n credential & node manifests with non-empty schemas', () => {
    const cred = new YtStudioApi();
    expect(cred.name).toBe('ytStudioApi');
    expect(cred.properties.some((p) => p.name === 'accessToken')).toBe(true);
    expect(cred.properties.some((p) => p.name === 'webhookSecret')).toBe(true);
    expect(YT_STUDIO_N8N_CUSTOM_EXTENSION_MANIFEST.nodes).toHaveLength(2);
    expect(YT_STUDIO_N8N_CUSTOM_EXTENSION_MANIFEST.credentials).toHaveLength(1);
  });

  it('YtStudioAction executes authenticated backend operations and blocks embedded URL credentials', async () => {
    expect(() => sanitizePlatformBaseUrl('http://user:pass@api:4000')).toThrow(
      'must not contain embedded credentials',
    );
    expect(() => sanitizePlatformBaseUrl('ftp://api:4000')).toThrow(
      'must use http:// or https://',
    );

    const seoSpec = buildPlatformRequestSpec({
      resource: 'agent',
      operation: 'runSeo',
      channelId: 'ch-71',
      videoId: 'vid-71',
      payload: { primaryKeyword: 'postgres upgrade' },
    });
    expect(seoSpec).toEqual({
      method: 'POST',
      path: '/api/v1/ai/seo',
      body: {
        channelId: 'ch-71',
        videoId: 'vid-71',
        primaryKeyword: 'postgres upgrade',
      },
    });

    const httpRequests: N8nHttpRequestOptions[] = [];
    const httpRequestMock = vi.fn(async (opts: N8nHttpRequestOptions) => {
      httpRequests.push(opts);
      return { success: true, data: { run: { id: 'run-71' } } };
    });

    const node = new YtStudioAction();
    const ctx: IExecuteFunctions = {
      getInputData: () => [{ json: { trigger: 'manual' } }],
      getNodeParameter: (name: string) => {
        const params: Record<string, unknown> = {
          resource: 'video',
          operation: 'publishNow',
          channelId: 'ch-71',
          videoId: 'vid-71',
          payloadJson: '{"privacyStatus":"public"}',
        };
        return params[name];
      },
      getCredentials: async () => ({
        baseUrl: 'http://api.internal:4000/',
        workspaceId: 'ws-71',
        accessToken: 'jwt-access-token-71',
      }),
      helpers: { httpRequest: httpRequestMock },
    };

    const output = await node.execute!.call(ctx);
    expect(httpRequestMock).toHaveBeenCalledTimes(1);
    expect(httpRequests[0]).toMatchObject({
      method: 'POST',
      url: 'http://api.internal:4000/api/v1/videos/vid-71/publish',
      headers: {
        Authorization: 'Bearer jwt-access-token-71',
        'x-workspace-id': 'ws-71',
      },
      body: { privacyStatus: 'public' },
    });
    expect(output[0]?.[0]?.json).toEqual({ success: true, data: { run: { id: 'run-71' } } });
  });

  it('YtStudioTrigger verifies HMAC-SHA256 signatures, filters event types, and rejects tampering', async () => {
    const trigger = new YtStudioTrigger();
    const secret = 'custom_node_webhook_secret_min_32chars';
    const ts = new Date().toISOString();
    const body = {
      eventId: 'evt-71',
      eventType: 'video.published',
      workspaceId: 'ws-71',
      data: { videoId: 'vid-71' },
    };
    const rawBody = JSON.stringify(body);
    const sig = signWebhookPayload({ secret, timestamp: ts, body: rawBody });

    const validCtx: IWebhookFunctions = {
      getHeaderData: () => ({
        [N8N_WEBHOOK_HEADERS.SIGNATURE]: sig,
        [N8N_WEBHOOK_HEADERS.TIMESTAMP]: ts,
      }),
      getBodyData: () => body,
      getRawBody: () => rawBody,
      getNodeParameter: (name: string) => {
        if (name === 'enforceSignature') return true;
        if (name === 'eventTypes') return ['video.published'];
        return undefined;
      },
      getCredentials: async () => ({ webhookSecret: secret }),
    };

    const accepted = await trigger.webhook!.call(validCtx);
    expect(accepted.webhookResponse?.statusCode).toBe(200);
    expect(accepted.workflowData?.[0]?.[0]?.json).toEqual(body);

    const forgedCtx: IWebhookFunctions = {
      ...validCtx,
      getHeaderData: () => ({
        [N8N_WEBHOOK_HEADERS.SIGNATURE]: 'sha256=' + 'f'.repeat(64),
        [N8N_WEBHOOK_HEADERS.TIMESTAMP]: ts,
      }),
    };
    const rejected = await trigger.webhook!.call(forgedCtx);
    expect(rejected.webhookResponse?.statusCode).toBe(401);

    const ignoredCtx: IWebhookFunctions = {
      ...validCtx,
      getNodeParameter: (name: string) => {
        if (name === 'enforceSignature') return true;
        if (name === 'eventTypes') return ['comment.flagged'];
        return undefined;
      },
    };
    const ignored = await trigger.webhook!.call(ignoredCtx);
    expect(ignored.webhookResponse?.statusCode).toBe(202);
  });
});
