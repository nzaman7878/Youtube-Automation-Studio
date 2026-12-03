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

describe('Phase 55: SEO Agent API (/api/v1/ai/seo)', () => {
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
      name: 'SEO Lab Studio',
      slug: 'seo-lab-studio',
      ownerId: 'owner-55',
      tier: SubscriptionTier.PRO,
      members: [
        { userId: 'editor-55', role: UserRole.EDITOR, joinedAt: new Date() },
        { userId: 'viewer-55', role: UserRole.VIEWER, joinedAt: new Date() },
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
      youtubeChannelId: 'UCseo5500000000000000001',
      metadata: {
        title: 'Cloud Architecture Pro',
        description: 'Infrastructure and databases',
        country: 'US',
      },
      isDeleted: false,
    });
    channelRepo.channels.push(channel);
    channelId = String(channel._id);

    const video = new VideoModel({
      workspaceId,
      channelId,
      status: VideoPipelineStatus.SEO_REVIEW,
      metadata: {
        title: 'Zero-Downtime Postgres Upgrades',
        description: 'Step-by-step logical replication guide for zero downtime PostgreSQL major upgrades.',
        tags: ['postgres'],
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
          titleVariants: [
            {
              title: 'Zero-Downtime Postgres Upgrades with Logical Replication',
              angle: 'HOW_TO',
              ctrScore: 84,
            },
            {
              title: 'Postgres Upgrades Without Downtime (Exact Checklist)',
              angle: 'SEARCH',
              ctrScore: 92,
            },
          ],
          description:
            'Upgrade Postgres major versions without taking downtime using logical replication.\n\n00:00 Intro & Hook\n00:15 Logical Replication Setup\n02:10 Cutover Checklist',
          tags: [
            'postgres upgrade zero downtime',
            'postgresql logical replication',
            'rds major upgrade',
            'database migration',
            'postgres ops',
          ],
          hashtags: ['#Postgres', '#DatabaseOps'],
        }),
        tokenUsage: { promptTokens: 210, completionTokens: 165, totalTokens: 375 },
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
      sub: 'editor-55',
      email: 'editor@ytstudio.local',
      role: UserRole.EDITOR,
    });
    viewerToken = signAccessToken({
      sub: 'viewer-55',
      email: 'viewer@ytstudio.local',
      role: UserRole.VIEWER,
    });
  });

  it('chains a Script run into POST /api/v1/ai/seo, derives chapter markers, and persists SEO_REVIEW run', async () => {
    const priorScriptRun = await runRepo.createRun({
      workspaceId,
      channelId,
      videoId,
      agentType: AgentType.SCRIPT,
      stage: VideoPipelineStatus.SCRIPTING,
      threadId: 'script-seed-55',
      checkpointThreadKey: `${workspaceId}:script-seed-55`,
      status: 'COMPLETED',
      rawOutput: '{}',
      input: { videoTitle: 'Zero-Downtime Postgres Upgrades' },
      output: {
        videoTitle: 'Zero-Downtime Postgres Upgrades',
        hook: {
          openingLine: 'Never schedule a 2 AM maintenance window for a major Postgres version bump again.',
        },
        sections: [
          { heading: 'Logical Replication Setup', timestampStart: '00:15' },
          { heading: 'Cutover Checklist', timestampStart: '02:10' },
        ],
      },
      stepTraces: [],
      tokenUsage: { promptTokens: 80, completionTokens: 60, totalTokens: 140 },
      costUsd: 0.001,
      durationMs: 25,
    });

    const res = await request(app)
      .post('/api/v1/ai/seo')
      .set('Authorization', `Bearer ${editorToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        scriptRunId: String(priorScriptRun._id),
        primaryKeyword: 'postgres upgrade zero downtime',
        secondaryKeywords: ['logical replication', 'rds cutover'],
      });

    expect(res.status).toBe(201);
    const run = res.body.data.run;
    expect(run.agentType).toBe(AgentType.SEO);
    expect(run.stage).toBe(VideoPipelineStatus.SEO_REVIEW);
    expect(run.status).toBe('COMPLETED');
    expect(run.channelId).toBe(channelId);
    expect(run.videoId).toBe(videoId);
    expect(run.output.recommendedTitle).toBe('Postgres Upgrades Without Downtime (Exact Checklist)');
    expect(run.output.chapters).toEqual([
      { timestamp: '00:00', title: 'Intro & Hook' },
      { timestamp: '00:15', title: 'Logical Replication Setup' },
      { timestamp: '02:10', title: 'Cutover Checklist' },
    ]);
    expect(run.output.tags.length).toBeLessThanOrEqual(15);

    expect(auditRepo.audits).toHaveLength(1);
    expect(auditRepo.audits[0]?.promptSnapshot).toContain('Zero-Downtime Postgres Upgrades');
    expect(auditRepo.audits[0]?.promptSnapshot).toContain('Cloud Architecture Pro');
    expect(auditRepo.audits[0]?.promptSnapshot).toContain('00:15 Logical Replication Setup');
  });

  it('hydrates video metadata via videoId and enforces 404, 403 RBAC, and 400 validation errors', async () => {
    const videoSeoRes = await request(app)
      .post('/api/v1/ai/seo')
      .set('Authorization', `Bearer ${editorToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        videoId,
        primaryKeyword: 'postgres upgrade',
      });

    expect(videoSeoRes.status).toBe(201);
    expect(videoSeoRes.body.data.run.videoId).toBe(videoId);
    expect(videoSeoRes.body.data.run.channelId).toBe(channelId);

    const missingScriptRes = await request(app)
      .post('/api/v1/ai/seo')
      .set('Authorization', `Bearer ${editorToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        scriptRunId: '000000000000000000000000',
        primaryKeyword: 'postgres upgrade',
      });
    expect(missingScriptRes.status).toBe(404);

    const missingVideoRes = await request(app)
      .post('/api/v1/ai/seo')
      .set('Authorization', `Bearer ${editorToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        videoId: '000000000000000000000000',
        primaryKeyword: 'postgres upgrade',
      });
    expect(missingVideoRes.status).toBe(404);

    const viewerRes = await request(app)
      .post('/api/v1/ai/seo')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        videoTitle: 'Blocked Title',
        primaryKeyword: 'postgres upgrade',
      });
    expect(viewerRes.status).toBe(403);

    const invalidRes = await request(app)
      .post('/api/v1/ai/seo')
      .set('Authorization', `Bearer ${editorToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        primaryKeyword: 'missing title source',
      });
    expect(invalidRes.status).toBe(400);
  });
});
