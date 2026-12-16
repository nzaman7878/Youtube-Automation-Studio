import {
  AnalyticsWindowEnum,
  estimateScriptMetrics,
  GetChannelAnalyticsOverviewQuerySchema,
  ListVideosQuerySchema,
  PrivacyStatus,
  PrivacyStatusSchema,
  QuotaConstants,
  UserRole,
  VideoPipelineStatus,
  type AnalyticsWindow,
  type ListVideosQueryInput,
  type VideoPipelineStatus as VideoPipelineStatusType,
} from '@yt-studio/shared';
import { z } from 'zod';
import { type MCPAuthContext } from './auth.js';
import { type MCPToolDefinition } from './protocol.js';
import {
  createMCPServer,
  type MCPServer,
  type MCPServerOptions,
} from './server.js';

export interface MCPVideoSummary {
  videoId: string;
  workspaceId: string;
  channelId: string;
  youtubeVideoId?: string;
  title: string;
  description: string;
  tags: string[];
  categoryId: string;
  privacyStatus: PrivacyStatus;
  status: VideoPipelineStatusType;
  scheduledPublishTime?: string;
  views: number;
  likes: number;
}

export interface DraftVideoScriptToolInput {
  channelId: string;
  topic: string;
  targetAudience?: string;
  tone?: 'EDUCATIONAL' | 'STORYTELLING' | 'FAST_PACED' | 'ANALYTICAL';
  targetDurationMinutes?: number;
  videoId?: string;
}

export interface UpdateVideoMetadataToolInput {
  videoId: string;
  title?: string;
  description?: string;
  tags?: string[];
  categoryId?: string;
  privacyStatus?: PrivacyStatus;
  syncToYouTube: boolean;
}

export interface SchedulePublishToolInput {
  videoId: string;
  scheduledPublishTime: Date;
  syncToYouTube: boolean;
}

export interface StudioMCPBackendClient {
  listVideos(
    auth: MCPAuthContext,
    input: ListVideosQueryInput,
  ): Promise<{
    videos: MCPVideoSummary[];
    total: number;
    page: number;
    limit: number;
  }>;
  getChannelAnalytics(
    auth: MCPAuthContext,
    input: { channelId?: string; window: AnalyticsWindow },
  ): Promise<Record<string, unknown>>;
  draftVideoScript(
    auth: MCPAuthContext,
    input: DraftVideoScriptToolInput,
  ): Promise<Record<string, unknown>>;
  updateVideoMetadata(
    auth: MCPAuthContext,
    input: UpdateVideoMetadataToolInput,
  ): Promise<Record<string, unknown>>;
  schedulePublish(
    auth: MCPAuthContext,
    input: SchedulePublishToolInput,
  ): Promise<Record<string, unknown>>;
}

export const DraftVideoScriptToolSchema = z.object({
  channelId: z.string().trim().min(1, 'channelId is required'),
  topic: z.string().trim().min(3, 'topic must be at least 3 characters').max(200),
  targetAudience: z.string().trim().max(120).optional(),
  tone: z
    .enum(['EDUCATIONAL', 'STORYTELLING', 'FAST_PACED', 'ANALYTICAL'])
    .default('EDUCATIONAL'),
  targetDurationMinutes: z.coerce.number().int().min(1).max(60).default(8),
  videoId: z.string().trim().min(1).optional(),
});

export const UpdateVideoMetadataToolSchema = z
  .object({
    videoId: z.string().trim().min(1, 'videoId is required'),
    title: z
      .string()
      .trim()
      .min(1, 'Title cannot be empty')
      .max(100, 'YouTube video title cannot exceed 100 characters')
      .optional(),
    description: z
      .string()
      .max(5000, 'YouTube video description cannot exceed 5000 characters')
      .optional(),
    tags: z
      .array(z.string().trim().min(1).max(100))
      .optional()
      .refine(
        (tags) => !tags || tags.join(',').length <= 500,
        'Total character count of video tags joined with commas must not exceed 500 characters',
      ),
    categoryId: z.string().trim().regex(/^\d+$/).optional(),
    privacyStatus: PrivacyStatusSchema.optional(),
    syncToYouTube: z.boolean().default(true),
  })
  .refine(
    (d) =>
      d.title !== undefined ||
      d.description !== undefined ||
      d.tags !== undefined ||
      d.categoryId !== undefined ||
      d.privacyStatus !== undefined,
    { message: 'At least one metadata field must be provided' },
  );

export const SchedulePublishToolSchema = z.object({
  videoId: z.string().trim().min(1, 'videoId is required'),
  scheduledPublishTime: z.coerce.date(),
  syncToYouTube: z.boolean().default(true),
});

export class InMemoryStudioMCPBackendClient implements StudioMCPBackendClient {
  public videos: MCPVideoSummary[] = [];
  public workspaceQuotaUsagePercent = new Map<string, number>();

  private assertQuotaAvailable(workspaceId: string, syncToYouTube: boolean): void {
    if (!syncToYouTube) return;
    const pct = this.workspaceQuotaUsagePercent.get(workspaceId) ?? 0;
    if (pct >= QuotaConstants.CIRCUIT_BREAKER_THRESHOLD_PERCENT) {
      throw new Error(
        `YouTube API quota circuit breaker is open (${pct}% used >= ${QuotaConstants.CIRCUIT_BREAKER_THRESHOLD_PERCENT}% limit)`,
      );
    }
  }

  public async listVideos(
    auth: MCPAuthContext,
    input: ListVideosQueryInput,
  ): Promise<{
    videos: MCPVideoSummary[];
    total: number;
    page: number;
    limit: number;
  }> {
    const filtered = this.videos.filter((v) => {
      if (v.workspaceId !== auth.workspaceId) return false;
      if (input.channelId && v.channelId !== input.channelId) return false;
      if (input.status && v.status !== input.status) return false;
      if (input.privacyStatus && v.privacyStatus !== input.privacyStatus) return false;
      if (input.search) {
        const q = input.search.toLowerCase();
        if (
          !v.title.toLowerCase().includes(q) &&
          !v.description.toLowerCase().includes(q)
        ) {
          return false;
        }
      }
      return true;
    });

    const start = (input.page - 1) * input.limit;
    return {
      videos: filtered.slice(start, start + input.limit),
      total: filtered.length,
      page: input.page,
      limit: input.limit,
    };
  }

  public async getChannelAnalytics(
    auth: MCPAuthContext,
    input: { channelId?: string; window: AnalyticsWindow },
  ): Promise<Record<string, unknown>> {
    const scale =
      input.window === '7D' ? 0.28 : input.window === '90D' ? 2.6 : 1.0;

    const scoped = this.videos.filter(
      (v) =>
        v.workspaceId === auth.workspaceId &&
        (!input.channelId ||
          input.channelId === 'ALL' ||
          v.channelId === input.channelId),
    );

    const totalViews = Math.round(
      scoped.reduce((sum, v) => sum + v.views, 0) * scale,
    );
    const totalLikes = Math.round(
      scoped.reduce((sum, v) => sum + v.likes, 0) * scale,
    );
    const avgEngagementRatePercent =
      totalViews > 0 ? Number(((totalLikes / totalViews) * 100).toFixed(2)) : 0;

    return {
      workspaceId: auth.workspaceId,
      channelId: input.channelId ?? 'ALL',
      window: input.window,
      videoCount: scoped.length,
      kpis: {
        totalViews,
        totalLikes,
        estimatedWatchTimeHours: Number((totalViews * 0.045).toFixed(1)),
        avgEngagementRatePercent,
        ctrPercent: totalViews > 0 ? 5.9 : 0,
      },
      topVideos: scoped
        .slice()
        .sort((a, b) => b.views - a.views)
        .slice(0, 5)
        .map((v) => ({
          videoId: v.videoId,
          title: v.title,
          views: Math.round(v.views * scale),
        })),
    };
  }

  public async draftVideoScript(
    auth: MCPAuthContext,
    input: DraftVideoScriptToolInput,
  ): Promise<Record<string, unknown>> {
    const openingHook = `Here is the production-grade way to master ${input.topic} without wasting YouTube API quota.`;
    const sections = [
      {
        heading: '1. Core Architecture & Constraints',
        spokenScript: `When building ${input.topic} for ${input.targetAudience ?? 'technical creators'}, start by enforcing strict schema validation and quota budgeting.`,
        visualCue: 'Show architecture diagram and quota meter',
      },
      {
        heading: '2. Step-by-Step Implementation',
        spokenScript: `Using a ${input.tone ?? 'EDUCATIONAL'} workflow, we isolate side effects inside background workers and preserve full audit trails.`,
        visualCue: 'Walk through TypeScript implementation and live telemetry',
      },
    ];
    const closingCta =
      'Subscribe and open the Architecture docs link below for the complete template.';

    const metrics = estimateScriptMetrics({
      openingHook,
      sections,
      closingCta,
    });

    if (input.videoId) {
      const target = this.videos.find(
        (v) => v.videoId === input.videoId && v.workspaceId === auth.workspaceId,
      );
      if (!target) {
        throw new Error(`Video ${input.videoId} not found in workspace`);
      }
      target.status = VideoPipelineStatus.SCRIPTING;
    }

    return {
      workspaceId: auth.workspaceId,
      channelId: input.channelId,
      videoId: input.videoId,
      topic: input.topic,
      tone: input.tone ?? 'EDUCATIONAL',
      openingHook,
      sections,
      closingCta,
      wordCount: metrics.wordCount,
      estimatedDurationSeconds: metrics.estimatedDurationSeconds,
      targetDurationMinutes: input.targetDurationMinutes ?? 8,
    };
  }

  public async updateVideoMetadata(
    auth: MCPAuthContext,
    input: UpdateVideoMetadataToolInput,
  ): Promise<Record<string, unknown>> {
    const video = this.videos.find(
      (v) => v.videoId === input.videoId && v.workspaceId === auth.workspaceId,
    );
    if (!video) {
      throw new Error(`Video ${input.videoId} not found in workspace`);
    }

    this.assertQuotaAvailable(auth.workspaceId, input.syncToYouTube);

    if (input.title !== undefined) video.title = input.title;
    if (input.description !== undefined) video.description = input.description;
    if (input.tags !== undefined) video.tags = [...input.tags];
    if (input.categoryId !== undefined) video.categoryId = input.categoryId;
    if (input.privacyStatus !== undefined) video.privacyStatus = input.privacyStatus;

    return {
      updated: true,
      syncedToYouTube: input.syncToYouTube,
      quotaCost: input.syncToYouTube ? QuotaConstants.COST_MUTATION : 0,
      video,
    };
  }

  public async schedulePublish(
    auth: MCPAuthContext,
    input: SchedulePublishToolInput,
  ): Promise<Record<string, unknown>> {
    const video = this.videos.find(
      (v) => v.videoId === input.videoId && v.workspaceId === auth.workspaceId,
    );
    if (!video) {
      throw new Error(`Video ${input.videoId} not found in workspace`);
    }

    this.assertQuotaAvailable(auth.workspaceId, input.syncToYouTube);

    const publishIso = input.scheduledPublishTime.toISOString();
    video.status = VideoPipelineStatus.SCHEDULED;
    video.privacyStatus = PrivacyStatus.PRIVATE;
    video.scheduledPublishTime = publishIso;

    return {
      scheduled: true,
      videoId: video.videoId,
      status: video.status,
      scheduledPublishTime: publishIso,
      syncedToYouTube: input.syncToYouTube,
      jobId: `sched-${video.videoId}-${input.scheduledPublishTime.getTime()}`,
    };
  }
}

export interface HttpStudioMCPBackendClientOptions {
  apiBaseUrl: string;
  apiKey?: string;
  fetchImpl?: typeof fetch;
}

/**
 * Production REST adapter forwarding MCP tool executions to `@yt-studio/api`.
 */
export class HttpStudioMCPBackendClient implements StudioMCPBackendClient {
  private readonly apiBaseUrl: string;
  private readonly apiKey?: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: HttpStudioMCPBackendClientOptions) {
    this.apiBaseUrl = options.apiBaseUrl.replace(/\/+$/, '');
    this.apiKey = options.apiKey;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private async requestJson<T>(
    auth: MCPAuthContext,
    path: string,
    init: { method: string; body?: unknown },
  ): Promise<T> {
    const response = await this.fetchImpl(`${this.apiBaseUrl}${path}`, {
      method: init.method,
      headers: {
        'content-type': 'application/json',
        'x-workspace-id': auth.workspaceId,
        ...(this.apiKey ? { authorization: `Bearer ${this.apiKey}` } : {}),
      },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    });

    const json = (await response.json()) as {
      data?: T;
      error?: { message?: string };
    };
    if (!response.ok) {
      throw new Error(
        json.error?.message ?? `API request ${path} failed with ${response.status}`,
      );
    }
    return (json.data ?? json) as T;
  }

  public async listVideos(auth: MCPAuthContext, input: ListVideosQueryInput) {
    const qs = new URLSearchParams();
    if (input.channelId) qs.set('channelId', input.channelId);
    if (input.status) qs.set('status', input.status);
    if (input.privacyStatus) qs.set('privacyStatus', input.privacyStatus);
    if (input.search) qs.set('search', input.search);
    qs.set('page', String(input.page));
    qs.set('limit', String(input.limit));
    return this.requestJson<{
      videos: MCPVideoSummary[];
      total: number;
      page: number;
      limit: number;
    }>(auth, `/api/v1/videos?${qs.toString()}`, { method: 'GET' });
  }

  public async getChannelAnalytics(
    auth: MCPAuthContext,
    input: { channelId?: string; window: AnalyticsWindow },
  ) {
    const qs = new URLSearchParams({ window: input.window });
    if (input.channelId) qs.set('channelId', input.channelId);
    return this.requestJson<Record<string, unknown>>(
      auth,
      `/api/v1/analytics/channel?${qs.toString()}`,
      { method: 'GET' },
    );
  }

  public async draftVideoScript(
    auth: MCPAuthContext,
    input: DraftVideoScriptToolInput,
  ) {
    return this.requestJson<Record<string, unknown>>(auth, '/api/v1/ai/scripts', {
      method: 'POST',
      body: input,
    });
  }

  public async updateVideoMetadata(
    auth: MCPAuthContext,
    input: UpdateVideoMetadataToolInput,
  ) {
    const { videoId, ...patch } = input;
    return this.requestJson<Record<string, unknown>>(
      auth,
      `/api/v1/videos/${encodeURIComponent(videoId)}/metadata`,
      { method: 'PATCH', body: patch },
    );
  }

  public async schedulePublish(
    auth: MCPAuthContext,
    input: SchedulePublishToolInput,
  ) {
    const { videoId, scheduledPublishTime, syncToYouTube } = input;
    return this.requestJson<Record<string, unknown>>(
      auth,
      `/api/v1/videos/${encodeURIComponent(videoId)}/schedule`,
      {
        method: 'POST',
        body: {
          scheduledPublishTime: scheduledPublishTime.toISOString(),
          syncToYouTube,
        },
      },
    );
  }
}

export function createStudioMCPTools(
  backend: StudioMCPBackendClient,
): MCPToolDefinition<unknown>[] {
  const listVideosTool: MCPToolDefinition<ListVideosQueryInput> = {
    name: 'list_videos',
    description:
      'Lists workspace videos filtered by channelId, VideoPipelineStatus, privacyStatus, or search query.',
    inputSchema: {
      type: 'object',
      properties: {
        channelId: { type: 'string' },
        status: { type: 'string', enum: Object.values(VideoPipelineStatus) },
        privacyStatus: { type: 'string', enum: Object.values(PrivacyStatus) },
        search: { type: 'string' },
        page: { type: 'number' },
        limit: { type: 'number' },
      },
    },
    zodSchema: ListVideosQuerySchema,
    requiredScopes: ['videos:read'],
    minimumRole: UserRole.VIEWER,
    handler: async (input, ctx) => {
      const result = await backend.listVideos(ctx.auth, input);
      return {
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
        structuredContent: result,
      };
    },
  };

  const getChannelAnalyticsTool: MCPToolDefinition<{
    channelId?: string;
    window: AnalyticsWindow;
  }> = {
    name: 'get_channel_analytics',
    description:
      'Retrieves channel analytics KPIs (views, watch-time hours, CTR, engagement rate) across 7D, 28D, or 90D.',
    inputSchema: {
      type: 'object',
      properties: {
        channelId: { type: 'string' },
        window: { type: 'string', enum: AnalyticsWindowEnum.options },
      },
    },
    zodSchema: GetChannelAnalyticsOverviewQuerySchema,
    requiredScopes: ['analytics:read'],
    minimumRole: UserRole.VIEWER,
    handler: async (input, ctx) => {
      const result = await backend.getChannelAnalytics(ctx.auth, input);
      return {
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
        structuredContent: result,
      };
    },
  };

  const draftVideoScriptTool: MCPToolDefinition<DraftVideoScriptToolInput> = {
    name: 'draft_video_script',
    description:
      'Generates a structured video script draft (hook, timestamped sections, CTA) and estimates speaking duration.',
    inputSchema: {
      type: 'object',
      properties: {
        channelId: { type: 'string' },
        topic: { type: 'string' },
        targetAudience: { type: 'string' },
        tone: {
          type: 'string',
          enum: ['EDUCATIONAL', 'STORYTELLING', 'FAST_PACED', 'ANALYTICAL'],
        },
        targetDurationMinutes: { type: 'number' },
        videoId: { type: 'string' },
      },
      required: ['channelId', 'topic'],
    },
    zodSchema: DraftVideoScriptToolSchema,
    requiredScopes: ['videos:write'],
    minimumRole: UserRole.EDITOR,
    handler: async (input, ctx) => {
      const result = await backend.draftVideoScript(ctx.auth, input);
      return {
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
        structuredContent: result,
      };
    },
  };

  const updateVideoMetadataTool: MCPToolDefinition<UpdateVideoMetadataToolInput> = {
    name: 'update_video_metadata',
    description:
      'Updates video metadata enforcing YouTube limits (<=100-char title, <=5000-char description, <=500-char tags) and quota checks.',
    inputSchema: {
      type: 'object',
      properties: {
        videoId: { type: 'string' },
        title: { type: 'string', maxLength: 100 },
        description: { type: 'string', maxLength: 5000 },
        tags: { type: 'array', items: { type: 'string' } },
        categoryId: { type: 'string' },
        privacyStatus: { type: 'string', enum: Object.values(PrivacyStatus) },
        syncToYouTube: { type: 'boolean' },
      },
      required: ['videoId'],
    },
    zodSchema: UpdateVideoMetadataToolSchema,
    requiredScopes: ['videos:write'],
    minimumRole: UserRole.EDITOR,
    handler: async (input, ctx) => {
      const result = await backend.updateVideoMetadata(ctx.auth, input);
      return {
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
        structuredContent: result,
      };
    },
  };

  const schedulePublishTool: MCPToolDefinition<SchedulePublishToolInput> = {
    name: 'schedule_publish',
    description:
      'Schedules a staged private video for automated publication at an ISO timestamp with quota safeguard checks.',
    inputSchema: {
      type: 'object',
      properties: {
        videoId: { type: 'string' },
        scheduledPublishTime: { type: 'string', format: 'date-time' },
        syncToYouTube: { type: 'boolean' },
      },
      required: ['videoId', 'scheduledPublishTime'],
    },
    zodSchema: SchedulePublishToolSchema,
    requiredScopes: ['videos:write'],
    minimumRole: UserRole.EDITOR,
    handler: async (input, ctx) => {
      const result = await backend.schedulePublish(ctx.auth, input);
      return {
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
        structuredContent: result,
      };
    },
  };

  return [
    listVideosTool,
    getChannelAnalyticsTool,
    draftVideoScriptTool,
    updateVideoMetadataTool,
    schedulePublishTool,
  ] as unknown as MCPToolDefinition<unknown>[];
}

export function registerStudioMCPTools(
  server: MCPServer,
  backend: StudioMCPBackendClient,
): void {
  for (const tool of createStudioMCPTools(backend)) {
    server.registerTool(tool);
  }
}

export interface StudioMCPServerOptions extends MCPServerOptions {
  backend?: StudioMCPBackendClient;
}

export function createStudioMCPServer(
  options: StudioMCPServerOptions = {},
): MCPServer {
  const { backend, ...serverOpts } = options;
  const server = createMCPServer(serverOpts);
  registerStudioMCPTools(server, backend ?? new InMemoryStudioMCPBackendClient());
  return server;
}
