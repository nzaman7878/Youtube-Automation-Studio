import {
  type IExecuteFunctions,
  type INodeExecutionData,
  type INodeType,
  type INodeTypeDescription,
} from '../types.js';

export function sanitizePlatformBaseUrl(rawUrl: string): string {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('YT Studio API Base URL must use http:// or https://');
  }
  if (parsed.username || parsed.password) {
    throw new Error('YT Studio API Base URL must not contain embedded credentials');
  }
  return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
}

export function buildPlatformRequestSpec(params: {
  resource: string;
  operation: string;
  channelId?: string;
  videoId?: string;
  payload: Record<string, unknown>;
}): { method: 'GET' | 'POST' | 'PATCH'; path: string; body?: Record<string, unknown> } {
  const { resource, operation, channelId, videoId, payload } = params;

  if (resource === 'agent') {
    const agentPathMap: Record<string, string> = {
      runResearch: '/api/v1/ai/research',
      runIdea: '/api/v1/ai/ideas',
      runSeo: '/api/v1/ai/seo',
      runModeration: '/api/v1/ai/moderation',
    };
    const path = agentPathMap[operation];
    if (!path) {
      throw new Error(`Unsupported agent operation '${operation}'`);
    }
    return {
      method: 'POST',
      path,
      body: {
        ...(channelId ? { channelId } : {}),
        ...(videoId ? { videoId } : {}),
        ...payload,
      },
    };
  }

  if (resource === 'video') {
    if (!videoId?.trim()) {
      throw new Error(`videoId is required for video.${operation}`);
    }
    const cleanId = encodeURIComponent(videoId.trim());
    if (operation === 'updateMetadata') {
      return { method: 'PATCH', path: `/api/v1/videos/${cleanId}/metadata`, body: payload };
    }
    if (operation === 'schedulePublish') {
      return { method: 'POST', path: `/api/v1/videos/${cleanId}/schedule`, body: payload };
    }
    if (operation === 'publishNow') {
      return { method: 'POST', path: `/api/v1/videos/${cleanId}/publish`, body: payload };
    }
    throw new Error(`Unsupported video operation '${operation}'`);
  }

  if (resource === 'channel') {
    if (operation === 'listChannels') {
      return { method: 'GET', path: '/api/v1/youtube/channels' };
    }
    if (operation === 'syncChannel') {
      if (!channelId?.trim()) {
        throw new Error('channelId is required for channel.syncChannel');
      }
      return {
        method: 'POST',
        path: `/api/v1/youtube/channels/${encodeURIComponent(channelId.trim())}/sync`,
        body: payload,
      };
    }
    throw new Error(`Unsupported channel operation '${operation}'`);
  }

  throw new Error(`Unsupported YT Studio resource '${resource}'`);
}

/**
 * Custom n8n Action node wrapping authenticated YT Automation Studio Agent, Video, and Channel APIs.
 */
export class YtStudioAction implements INodeType {
  public readonly description: INodeTypeDescription = {
    displayName: 'YT Automation Studio',
    name: 'ytStudioAction',
    group: ['transform'],
    version: 1,
    subtitle: '={{$parameter["resource"] + ": " + $parameter["operation"]}}',
    description: 'Invoke YT Automation Studio AI agents, video publishing, and channel sync APIs',
    defaults: { name: 'YT Studio Action' },
    inputs: ['main'],
    outputs: ['main'],
    credentials: [{ name: 'ytStudioApi', required: true }],
    properties: [
      {
        displayName: 'Resource',
        name: 'resource',
        type: 'options',
        default: 'agent',
        options: [
          { name: 'AI Agent', value: 'agent' },
          { name: 'Video', value: 'video' },
          { name: 'Channel', value: 'channel' },
        ],
      },
      {
        displayName: 'Operation',
        name: 'operation',
        type: 'options',
        default: 'runSeo',
        options: [
          { name: 'Run Research Agent', value: 'runResearch' },
          { name: 'Run Idea Agent', value: 'runIdea' },
          { name: 'Run SEO Agent', value: 'runSeo' },
          { name: 'Run Moderation Agent', value: 'runModeration' },
          { name: 'Update Video Metadata', value: 'updateMetadata' },
          { name: 'Schedule Video Publish', value: 'schedulePublish' },
          { name: 'Publish Video Now', value: 'publishNow' },
          { name: 'Sync Channel', value: 'syncChannel' },
          { name: 'List Channels', value: 'listChannels' },
        ],
      },
      {
        displayName: 'Channel ID',
        name: 'channelId',
        type: 'string',
        default: '',
        required: false,
      },
      {
        displayName: 'Video ID',
        name: 'videoId',
        type: 'string',
        default: '',
        required: false,
      },
      {
        displayName: 'JSON Payload',
        name: 'payloadJson',
        type: 'json',
        default: '{}',
        required: false,
      },
    ],
  };

  public async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
    const items = this.getInputData();
    const creds = await this.getCredentials('ytStudioApi');
    const baseUrl = sanitizePlatformBaseUrl(String(creds['baseUrl'] ?? ''));
    const workspaceId = String(creds['workspaceId'] ?? '').trim();
    const accessToken = String(creds['accessToken'] ?? '').trim();

    if (!workspaceId || !accessToken) {
      throw new Error('ytStudioApi credentials require non-empty workspaceId and accessToken');
    }

    const out: INodeExecutionData[] = [];
    for (let i = 0; i < Math.max(1, items.length); i += 1) {
      const resource = String(this.getNodeParameter('resource', i, 'agent'));
      const operation = String(this.getNodeParameter('operation', i, 'runSeo'));
      const channelId = String(this.getNodeParameter('channelId', i, '') || '').trim() || undefined;
      const videoId = String(this.getNodeParameter('videoId', i, '') || '').trim() || undefined;
      const rawPayload = this.getNodeParameter('payloadJson', i, {});
      const payload =
        typeof rawPayload === 'string'
          ? (JSON.parse(rawPayload || '{}') as Record<string, unknown>)
          : ((rawPayload ?? {}) as Record<string, unknown>);

      const spec = buildPlatformRequestSpec({
        resource,
        operation,
        channelId,
        videoId,
        payload,
      });

      const response = await this.helpers.httpRequest({
        method: spec.method,
        url: `${baseUrl}${spec.path}`,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'x-workspace-id': workspaceId,
          'Content-Type': 'application/json',
        },
        ...(spec.body ? { body: spec.body } : {}),
        json: true,
      });

      out.push({
        json:
          response && typeof response === 'object'
            ? (response as Record<string, unknown>)
            : { result: response },
      });
    }

    return [out];
  }
}
