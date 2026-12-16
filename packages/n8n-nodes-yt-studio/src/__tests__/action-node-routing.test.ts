import { describe, expect, it, vi } from 'vitest';
import {
  YtStudioAction,
  buildPlatformRequestSpec,
  sanitizePlatformBaseUrl,
} from '../nodes/YtStudioAction.node.js';
import type { IExecuteFunctions } from '../types.js';

describe('@yt-studio/n8n-nodes YtStudioAction routing & validation', () => {
  it('sanitizes base URLs and rejects unsafe schemes or embedded credentials', () => {
    expect(sanitizePlatformBaseUrl('https://studio.example.com/api///')).toBe(
      'https://studio.example.com/api',
    );
    expect(() => sanitizePlatformBaseUrl('ftp://studio.example.com')).toThrow();
    expect(() => sanitizePlatformBaseUrl('https://user:pass@studio.example.com')).toThrow();
  });

  it('builds request specs across agent, video, and channel resources and rejects invalid inputs', () => {
    expect(
      buildPlatformRequestSpec({
        resource: 'video',
        operation: 'updateMetadata',
        videoId: 'vid-1',
        payload: { title: 'Updated' },
      }),
    ).toEqual({
      method: 'PATCH',
      path: '/api/v1/videos/vid-1/metadata',
      body: { title: 'Updated' },
    });

    expect(
      buildPlatformRequestSpec({
        resource: 'video',
        operation: 'schedulePublish',
        videoId: 'vid-1',
        payload: { scheduledPublishTime: '2027-01-01T00:00:00Z' },
      }).path,
    ).toBe('/api/v1/videos/vid-1/schedule');

    expect(
      buildPlatformRequestSpec({
        resource: 'video',
        operation: 'publishNow',
        videoId: 'vid-1',
        payload: {},
      }).path,
    ).toBe('/api/v1/videos/vid-1/publish');

    expect(
      buildPlatformRequestSpec({
        resource: 'channel',
        operation: 'listChannels',
        payload: {},
      }),
    ).toEqual({ method: 'GET', path: '/api/v1/youtube/channels' });

    expect(() =>
      buildPlatformRequestSpec({ resource: 'agent', operation: 'unknownOp', payload: {} }),
    ).toThrow();
    expect(() =>
      buildPlatformRequestSpec({ resource: 'video', operation: 'publishNow', payload: {} }),
    ).toThrow();
    expect(() =>
      buildPlatformRequestSpec({ resource: 'video', operation: 'badOp', videoId: 'v1', payload: {} }),
    ).toThrow();
    expect(() =>
      buildPlatformRequestSpec({ resource: 'channel', operation: 'syncChannel', payload: {} }),
    ).toThrow();
    expect(() =>
      buildPlatformRequestSpec({ resource: 'channel', operation: 'badChanOp', payload: {} }),
    ).toThrow();
    expect(() =>
      buildPlatformRequestSpec({ resource: 'unknownRes', operation: 'x', payload: {} }),
    ).toThrow();
  });

  it('validates credentials and executes multi-resource operations in YtStudioAction', async () => {
    const node = new YtStudioAction();

    const invalidExec = {
      getInputData: () => [{ json: {} }],
      getCredentials: vi.fn().mockResolvedValue({
        baseUrl: 'https://studio.example.com',
        workspaceId: '',
        accessToken: 'tok',
      }),
      getNodeParameter: vi.fn(),
      helpers: { httpRequest: vi.fn() },
    } as unknown as IExecuteFunctions;
    await expect(node.execute.call(invalidExec)).rejects.toThrow(
      'ytStudioApi credentials require non-empty workspaceId and accessToken',
    );

    const httpRequest = vi.fn().mockResolvedValue({ success: true });
    const validExec = {
      getInputData: () => [{ json: {} }],
      getCredentials: vi.fn().mockResolvedValue({
        baseUrl: 'https://studio.example.com',
        workspaceId: 'ws-1',
        accessToken: 'tok-123',
      }),
      getNodeParameter: vi.fn((name: string) => {
        if (name === 'resource') return 'channel';
        if (name === 'operation') return 'syncChannel';
        if (name === 'channelId') return 'ch-1';
        if (name === 'payloadJson') return '{"force":true}';
        return '';
      }),
      helpers: { httpRequest },
    } as unknown as IExecuteFunctions;

    const result = await node.execute.call(validExec);
    expect(httpRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'POST',
        url: 'https://studio.example.com/api/v1/youtube/channels/ch-1/sync',
      }),
    );
    expect(result[0]?.[0]?.json).toEqual({ success: true });
  });
});
