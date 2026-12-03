import { beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import {
  AgentType,
  PrivacyStatus,
  SubscriptionTier,
  UserRole,
  VideoPipelineStatus,
  type AiUsageSummaryQueryInput,
  type ListAgentRunsQueryInput,
  type ListAiAuditsQueryInput,
  type ListPromptTemplatesQueryInput,
  type PromptVersion,
} from '@yt-studio/shared';
import {
  DeterministicMockLlmProvider,
  LlmClientRouter,
  WorkspaceScopedCheckpointer,
  defaultAgentRegistry,
} from '@yt-studio/agents';
import {
  AgentRunModel,
  type IAgentRunDocument,
} from '../models/agent-run.model.js';
import {
  AiGenerationAuditModel,
  type IAiGenerationAuditDocument,
} from '../models/ai-generation-audit.model.js';
import { AuditLogModel, type IAuditLogDocument } from '../models/audit-log.model.js';
import { ChannelModel, type IChannelDocument } from '../models/channel.model.js';
import {
  PromptTemplateModel,
  type IPromptTemplateDocument,
} from '../models/prompt-template.model.js';
import { VideoModel, type IVideoDocument } from '../models/video.model.js';
import { WorkspaceModel, type IWorkspaceDocument } from '../models/workspace.model.js';
import {
  type CreateAgentRunRecord,
  type IAgentRunRepository,
} from '../repositories/agent-run.repository.js';
import {
  computeAiUsageSummaryFromDocs,
  type CreateAiGenerationAuditRecord,
  type IAiGenerationAuditRepository,
} from '../repositories/ai-generation-audit.repository.js';
import {
  type AuditLogPage,
  type CreateAuditLogRecord,
  type IAuditLogRepository,
} from '../repositories/audit-log.repository.js';
import { type PaginatedResult } from '../repositories/base.repository.js';
import {
  type ChannelSettingsPatch,
  type ChannelSyncStatePatch,
  type IChannelRepository,
  type UpsertConnectedChannelRecord,
} from '../repositories/channel.repository.js';
import {
  type CreatePromptTemplateRecord,
  type IPromptTemplateRepository,
} from '../repositories/prompt-template.repository.js';
import {
  type CreateDraftVideoRecord,
  type IVideoRepository,
  type ListVideosFilter,
  type UpdateUploadSessionPatch,
  type UpsertSyncedVideoRecord,
} from '../repositories/video.repository.js';
import {
  type CreateWorkspaceRecord,
  type IWorkspaceRepository,
} from '../repositories/workspace.repository.js';
import { AgentController } from '../controllers/agent.controller.js';
import { AiController } from '../controllers/ai.controller.js';
import { PromptController } from '../controllers/prompt.controller.js';
import { errorMiddleware } from '../middlewares/error.middleware.js';
import { requestIdMiddleware } from '../middlewares/request-id.middleware.js';
import { createRequireWorkspaceMember } from '../middlewares/workspace.middleware.js';
import { createAiRouter } from '../routes/ai.routes.js';
import { AgentOrchestratorService } from '../services/agent-orchestrator.service.js';
import { AuditService } from '../services/audit.service.js';
import { LlmCostTrackingService } from '../services/llm-cost-tracking.service.js';
import { PromptRegistryService } from '../services/prompt-registry.service.js';
import { signAccessToken } from '../utils/jwt.js';

class InMemoryAgentRunRepository implements IAgentRunRepository {
  public runs: IAgentRunDocument[] = [];
  public async createRun(data: CreateAgentRunRecord) {
    const doc = new AgentRunModel({
      ...data,
      isDeleted: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    this.runs.push(doc);
    return doc;
  }
  public async findByIdInWorkspace(workspaceId: string, runId: string) {
    return (
      this.runs.find(
        (r) => String(r._id) === runId && r.workspaceId === workspaceId && !r.isDeleted,
      ) ?? null
    );
  }
  public async listByWorkspace(
    _w: string,
    _q?: Partial<ListAgentRunsQueryInput>,
  ): Promise<PaginatedResult<IAgentRunDocument>> {
    return { data: this.runs, total: this.runs.length, page: 1, limit: 20, totalPages: 1 };
  }
}

class InMemoryAiGenerationAuditRepository implements IAiGenerationAuditRepository {
  public audits: IAiGenerationAuditDocument[] = [];
  public async createAudit(data: CreateAiGenerationAuditRecord) {
    const doc = new AiGenerationAuditModel({
      ...data,
      isDeleted: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    this.audits.push(doc);
    return doc;
  }
  public async findByIdInWorkspace() {
    return null;
  }
  public async listByWorkspace(
    _w: string,
    _q?: Partial<ListAiAuditsQueryInput>,
  ): Promise<PaginatedResult<IAiGenerationAuditDocument>> {
    return { data: [], total: 0, page: 1, limit: 20, totalPages: 1 };
  }
  public async summarizeUsageInWorkspace(
    workspaceId: string,
    query: Partial<AiUsageSummaryQueryInput> = {},
  ) {
    return computeAiUsageSummaryFromDocs(this.audits, workspaceId, query);
  }
}

class InMemoryPromptTemplateRepository implements IPromptTemplateRepository {
  public templates: IPromptTemplateDocument[] = [];
  public async createTemplate(data: CreatePromptTemplateRecord) {
    const doc = new PromptTemplateModel({ ...data, isDeleted: false });
    this.templates.push(doc);
    return doc;
  }
  public async findByIdInWorkspace() {
    return null;
  }
  public async findByKeyInWorkspace() {
    return null;
  }
  public async listByWorkspace(
    _w: string,
    _q?: Partial<ListPromptTemplatesQueryInput>,
  ): Promise<PaginatedResult<IPromptTemplateDocument>> {
    return { data: [], total: 0, page: 1, limit: 20, totalPages: 1 };
  }
  public async appendVersionInWorkspace(
    _w: string,
    _t: string,
    _v: PromptVersion,
    _a: boolean,
  ) {
    return null;
  }
  public async activateVersionInWorkspace() {
    return null;
  }
  public async softDeleteInWorkspace() {
    return null;
  }
}

class InMemoryChannelRepository implements IChannelRepository {
  public channels: IChannelDocument[] = [];
  public async findById(id: string) {
    return this.channels.find((c) => String(c._id) === id && !c.isDeleted) ?? null;
  }
  public async findByIdInWorkspace(workspaceId: string, channelId: string) {
    return (
      this.channels.find(
        (c) => String(c._id) === channelId && c.workspaceId === workspaceId && !c.isDeleted,
      ) ?? null
    );
  }
  public async findByIdInWorkspaceWithCredentials() {
    return null;
  }
  public async findByIdWithCredentials() {
    return null;
  }
  public async findByWorkspaceAndYoutubeId() {
    return null;
  }
  public async listByWorkspace() {
    return [];
  }
  public async upsertConnectedChannel(_d: UpsertConnectedChannelRecord): Promise<IChannelDocument> {
    throw new Error('not needed');
  }
  public async updateChannelSettings(_w: string, _c: string, _p: ChannelSettingsPatch) {
    return null;
  }
  public async updateChannelCredentials() {
    return null;
  }
  public async markChannelAuthError() {
    return null;
  }
  public async updateSyncState(_w: string, _c: string, _p: ChannelSyncStatePatch) {
    return null;
  }
  public async setDefaultChannel() {
    return null;
  }
  public async softDeleteChannel() {
    return null;
  }
}

class InMemoryVideoRepository implements IVideoRepository {
  public videos: IVideoDocument[] = [];
  public async findByIdInWorkspace(workspaceId: string, videoId: string) {
    return (
      this.videos.find(
        (v) => String(v._id) === videoId && v.workspaceId === workspaceId && !v.isDeleted,
      ) ?? null
    );
  }
  public async findByYouTubeIdInWorkspace() {
    return null;
  }
  public async listByWorkspace(
    workspaceId: string,
    filter: ListVideosFilter = {},
  ): Promise<PaginatedResult<IVideoDocument>> {
    const rows = this.videos.filter(
      (v) =>
        v.workspaceId === workspaceId &&
        (!filter.channelId || v.channelId === filter.channelId) &&
        !v.isDeleted,
    );
    return { data: rows, total: rows.length, page: 1, limit: 20, totalPages: 1 };
  }
  public async listScheduledByWorkspace(): Promise<PaginatedResult<IVideoDocument>> {
    return { data: [], total: 0, page: 1, limit: 20, totalPages: 1 };
  }
  public async findDueScheduledVideos() {
    return [];
  }
  public async createDraftVideo(_d: CreateDraftVideoRecord): Promise<IVideoDocument> {
    throw new Error('not needed');
  }
  public async updateUploadSessionState(_w: string, _v: string, _p: UpdateUploadSessionPatch) {
    return null;
  }
  public async upsertSyncedVideo(_d: UpsertSyncedVideoRecord): Promise<IVideoDocument> {
    throw new Error('not needed');
  }
}

class InMemoryWorkspaceRepository implements IWorkspaceRepository {
  public workspaces: IWorkspaceDocument[] = [];
  public async findById(id: string) {
    return this.workspaces.find((w) => String(w._id) === id && !w.isDeleted) ?? null;
  }
  public async findBySlug() {
    return null;
  }
  public async existsBySlug() {
    return false;
  }
  public async findAllForUser() {
    return [];
  }
  public async createWorkspace(data: CreateWorkspaceRecord) {
    const doc = new WorkspaceModel(data);
    this.workspaces.push(doc);
    return doc;
  }
  public async updateWorkspace() {
    return null;
  }
  public async addMember() {
    return null;
  }
  public async updateMemberRole() {
    return null;
  }
  public async removeMember() {
    return null;
  }
  public async softDeleteWorkspace() {
    return false;
  }
}

class InMemoryAuditLogRepository implements IAuditLogRepository {
  public entries: IAuditLogDocument[] = [];
  public async createEntry(data: CreateAuditLogRecord): Promise<IAuditLogDocument> {
    const doc = new AuditLogModel({ ...data, createdAt: new Date() });
    this.entries.push(doc);
    return doc;
  }
  public async findById(): Promise<IAuditLogDocument | null> {
    return null;
  }
  public async findManyByWorkspace(): Promise<AuditLogPage> {
    return { data: [], total: 0, page: 1, limit: 20, totalPages: 0 };
  }
}

describe('Phase 56: Thumbnail Brief Agent API (/api/v1/ai/thumbnail-brief)', () => {
  let app: express.Express;
  let runRepo: InMemoryAgentRunRepository;
  let auditRepo: InMemoryAiGenerationAuditRepository;
  let videoRepo: InMemoryVideoRepository;
  let workspaceId: string;
  let channelId: string;
  let videoId: string;
  let editorToken: string;
  let viewerToken: string;

  beforeEach(async () => {
    runRepo = new InMemoryAgentRunRepository();
    auditRepo = new InMemoryAiGenerationAuditRepository();
    const promptRepo = new InMemoryPromptTemplateRepository();
    const channelRepo = new InMemoryChannelRepository();
    videoRepo = new InMemoryVideoRepository();
    const workspaceRepo = new InMemoryWorkspaceRepository();
    const auditLogRepo = new InMemoryAuditLogRepository();

    const ws = await workspaceRepo.createWorkspace({
      name: 'Thumbnail Lab',
      slug: 'thumbnail-lab',
      ownerId: 'owner-56',
      tier: SubscriptionTier.PRO,
      members: [
        { userId: 'editor-56', role: UserRole.EDITOR, joinedAt: new Date() },
        { userId: 'viewer-56', role: UserRole.VIEWER, joinedAt: new Date() },
      ],
      quotaConfig: {
        dailyQuotaLimit: 10000,
        reservedUploadQuota: 6000,
        circuitBreakerPercent: 85,
      },
    });
    workspaceId = String(ws._id);

    const channel = new ChannelModel({
      workspaceId,
      youtubeChannelId: 'UCthumb56000000000000001',
      metadata: {
        title: 'Cloud Architecture Studio',
        description: 'Systems engineering breakdowns',
        country: 'US',
      },
      isDeleted: false,
    });
    channelRepo.channels.push(channel);
    channelId = String(channel._id);

    const video = new VideoModel({
      workspaceId,
      channelId,
      status: VideoPipelineStatus.ASSET_PREPARATION,
      metadata: {
        title: 'Stop Kubernetes OOM Kills Forever',
        description: 'Deep dive into working_set_bytes vs RSS memory calculation.',
        tags: ['kubernetes'],
        categoryId: '28',
        privacyStatus: PrivacyStatus.PRIVATE,
        playlistIds: [],
      },
      isDeleted: false,
    });
    videoRepo.videos.push(video);
    videoId = String(video._id);

    const openaiMock = new DeterministicMockLlmProvider({
      provider: 'openai',
      responder: async () => ({
        content: JSON.stringify({
          concept: 'Split comparison of glowing OOM terminal error vs flat green latency line',
          focalPoints: ['Shocked developer', 'Exit code 137 terminal glow'],
          compositionLayout: 'Diagonal 2-zone contrast split',
          colorPalette: ['#0b1120', '#22d3ee', '#ef4444'],
          typographyBrief: {
            headline: 'FIX OOM KILLS IN PRODUCTION TODAY',
            fontStyle: 'ExtraBold Sans-Serif with black stroke',
            placement: 'Top-left safe quadrant',
          },
          visualCues: ['Bright cyan arrow from container icon to 0ms line'],
          emotionalHook: 'Panic turned into engineering confidence',
          abVariantIdeas: [
            {
              label: 'A/B Test 2',
              headline: 'STOP EXIT CODE 137 IMMEDIATELY',
              visualTwist: 'Minimalist red warning icon beside pod metric',
            },
          ],
        }),
        tokenUsage: { promptTokens: 200, completionTokens: 150, totalTokens: 350 },
      }),
    });

    const llmRouter = new LlmClientRouter({
      defaultProvider: 'openai',
      adapters: { openai: openaiMock },
    });

    const auditService = new AuditService(auditLogRepo);
    const costTracking = new LlmCostTrackingService({
      router: llmRouter,
      auditRepo,
    });
    const promptService = new PromptRegistryService({
      repo: promptRepo,
      audit: auditService,
    });
    const orchestrator = new AgentOrchestratorService({
      registry: defaultAgentRegistry,
      costTracking,
      prompts: promptService,
      runRepo,
      channelRepo,
      videoRepo,
      checkpointer: new WorkspaceScopedCheckpointer(),
      audit: auditService,
    });

    const appInstance = express();
    appInstance.use(express.json());
    appInstance.use(requestIdMiddleware);
    appInstance.use(
      '/api/v1/ai',
      createAiRouter(
        new AiController(costTracking),
        createRequireWorkspaceMember(workspaceRepo),
        new PromptController(promptService),
        new AgentController(orchestrator),
      ),
    );
    appInstance.use(errorMiddleware);
    app = appInstance;

    editorToken = signAccessToken({
      sub: 'editor-56',
      email: 'editor@ytstudio.local',
      role: UserRole.EDITOR,
    });
    viewerToken = signAccessToken({
      sub: 'viewer-56',
      email: 'viewer@ytstudio.local',
      role: UserRole.VIEWER,
    });
  });

  it('chains SEO + Script runs into POST /api/v1/ai/thumbnail-brief and persists ASSET_PREPARATION brief', async () => {
    const seoRun = await runRepo.createRun({
      workspaceId,
      channelId,
      videoId,
      agentType: AgentType.SEO,
      stage: VideoPipelineStatus.SEO_REVIEW,
      threadId: 'seo-seed-56',
      checkpointThreadKey: `${workspaceId}:seo-seed-56`,
      status: 'COMPLETED',
      rawOutput: '{}',
      input: { videoTitle: 'Stop Kubernetes OOM Kills Forever' },
      output: {
        recommendedTitle: 'Why Pods OOM-Kill Silently (Fix Checklist)',
        primaryKeyword: 'kubernetes oomkilled',
      },
      stepTraces: [],
      tokenUsage: { promptTokens: 40, completionTokens: 30, totalTokens: 70 },
      costUsd: 0.0004,
      durationMs: 12,
    });

    const scriptRun = await runRepo.createRun({
      workspaceId,
      channelId,
      videoId,
      agentType: AgentType.SCRIPT,
      stage: VideoPipelineStatus.SCRIPTING,
      threadId: 'script-seed-56',
      checkpointThreadKey: `${workspaceId}:script-seed-56`,
      status: 'COMPLETED',
      rawOutput: '{}',
      input: { videoTitle: 'Stop Kubernetes OOM Kills Forever' },
      output: {
        videoTitle: 'Stop Kubernetes OOM Kills Forever',
        hook: {
          curiosityLoop: 'Discover the kernel working_set metric hiding your memory spike.',
        },
      },
      stepTraces: [],
      tokenUsage: { promptTokens: 50, completionTokens: 40, totalTokens: 90 },
      costUsd: 0.0005,
      durationMs: 15,
    });

    const res = await request(app)
      .post('/api/v1/ai/thumbnail-brief')
      .set('Authorization', `Bearer ${editorToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        seoRunId: String(seoRun._id),
        scriptRunId: String(scriptRun._id),
        visualStyle: 'high-contrast developer dark UI',
        brandColors: ['#0B1120', '#22D3EE'],
      });

    expect(res.status).toBe(201);
    const run = res.body.data.run;
    expect(run.agentType).toBe(AgentType.THUMBNAIL_BRIEF);
    expect(run.stage).toBe(VideoPipelineStatus.ASSET_PREPARATION);
    expect(run.channelId).toBe(channelId);
    expect(run.videoId).toBe(videoId);
    expect(run.output.colorPalette).toEqual(['#0B1120', '#22D3EE', '#EF4444']);
    expect(run.output.typographyBrief.headline.length).toBeLessThanOrEqual(30);
    expect(run.output.contrastScore).toBeGreaterThanOrEqual(85);
    expect(run.output.abVariantIdeas[0]?.headline.length).toBeLessThanOrEqual(30);

    expect(auditRepo.audits).toHaveLength(1);
    expect(auditRepo.audits[0]?.promptSnapshot).toContain('Why Pods OOM-Kill Silently (Fix Checklist)');
    expect(auditRepo.audits[0]?.promptSnapshot).toContain('Discover the kernel working_set metric');
    expect(auditRepo.audits[0]?.promptSnapshot).toContain('keyword focus: kubernetes oomkilled');
  });

  it('hydrates video metadata by videoId and enforces 404, 403 RBAC, and 400 validation failures', async () => {
    const videoRes = await request(app)
      .post('/api/v1/ai/thumbnail-brief')
      .set('Authorization', `Bearer ${editorToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        videoId,
        emotionalHook: 'urgent curiosity',
      });

    expect(videoRes.status).toBe(201);
    expect(videoRes.body.data.run.videoId).toBe(videoId);
    expect(videoRes.body.data.run.channelId).toBe(channelId);

    const missingSeoRes = await request(app)
      .post('/api/v1/ai/thumbnail-brief')
      .set('Authorization', `Bearer ${editorToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        seoRunId: '000000000000000000000000',
      });
    expect(missingSeoRes.status).toBe(404);

    const missingScriptRes = await request(app)
      .post('/api/v1/ai/thumbnail-brief')
      .set('Authorization', `Bearer ${editorToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        scriptRunId: '000000000000000000000000',
      });
    expect(missingScriptRes.status).toBe(404);

    const missingVideoRes = await request(app)
      .post('/api/v1/ai/thumbnail-brief')
      .set('Authorization', `Bearer ${editorToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        videoId: '000000000000000000000000',
      });
    expect(missingVideoRes.status).toBe(404);

    const viewerRes = await request(app)
      .post('/api/v1/ai/thumbnail-brief')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        videoTitle: 'Blocked Thumb',
      });
    expect(viewerRes.status).toBe(403);

    const invalidRes = await request(app)
      .post('/api/v1/ai/thumbnail-brief')
      .set('Authorization', `Bearer ${editorToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        emotionalHook: 'missing source',
      });
    expect(invalidRes.status).toBe(400);
  });
});
