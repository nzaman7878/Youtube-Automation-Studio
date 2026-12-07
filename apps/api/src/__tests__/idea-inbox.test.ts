import { beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import {
  AgentType,
  SubscriptionTier,
  UserRole,
  VideoPipelineStatus,
  computeIdeaCompositeScore,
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
    const doc = new AgentRunModel({ ...data, isDeleted: false, createdAt: new Date() });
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
    workspaceId: string,
    query: Partial<ListAgentRunsQueryInput> = {},
  ): Promise<PaginatedResult<IAgentRunDocument>> {
    const filtered = this.runs.filter(
      (r) =>
        r.workspaceId === workspaceId &&
        (!query.agentType || r.agentType === query.agentType) &&
        (!query.channelId || r.channelId === query.channelId) &&
        !r.isDeleted,
    );
    return {
      data: filtered,
      total: filtered.length,
      page: 1,
      limit: query.limit ?? 50,
      totalPages: 1,
    };
  }
}

class InMemoryAiAuditRepository implements IAiGenerationAuditRepository {
  public audits: IAiGenerationAuditDocument[] = [];
  public async createAudit(data: CreateAiGenerationAuditRecord) {
    const doc = new AiGenerationAuditModel({ ...data, createdAt: new Date() });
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

class InMemoryPromptRepository implements IPromptTemplateRepository {
  public async createTemplate(data: CreatePromptTemplateRecord) {
    return new PromptTemplateModel({ ...data, isDeleted: false });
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
        (c) =>
          String(c._id) === channelId &&
          c.workspaceId === workspaceId &&
          !c.isDeleted,
      ) ?? null
    );
  }
  public async findByIdInWorkspaceWithCredentials(
    workspaceId: string,
    channelId: string,
  ) {
    return this.findByIdInWorkspace(workspaceId, channelId);
  }
  public async findByIdWithCredentials(id: string) {
    return this.findById(id);
  }
  public async findByWorkspaceAndYoutubeId() {
    return null;
  }
  public async listByWorkspace() {
    return [];
  }
  public async upsertConnectedChannel(data: UpsertConnectedChannelRecord) {
    const doc = new ChannelModel({ ...data, isActive: true, isDeleted: false });
    this.channels.push(doc);
    return doc;
  }
  public async updateChannelSettings(
    _w: string,
    _c: string,
    _p: ChannelSettingsPatch,
  ) {
    return null;
  }
  public async updateChannelCredentials() {
    return null;
  }
  public async markChannelAuthError() {
    return null;
  }
  public async updateSyncState(
    _w: string,
    _c: string,
    _p: ChannelSyncStatePatch,
  ) {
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
        (v) =>
          String(v._id) === videoId &&
          v.workspaceId === workspaceId &&
          !v.isDeleted,
      ) ?? null
    );
  }
  public async findByYouTubeIdInWorkspace() {
    return null;
  }
  public async listByWorkspace(): Promise<PaginatedResult<IVideoDocument>> {
    return { data: [], total: 0, page: 1, limit: 20, totalPages: 1 };
  }
  public async listScheduledByWorkspace(): Promise<PaginatedResult<IVideoDocument>> {
    return { data: [], total: 0, page: 1, limit: 20, totalPages: 1 };
  }
  public async findDueScheduledVideos() {
    return [];
  }
  public async createDraftVideo(data: CreateDraftVideoRecord) {
    const doc = new VideoModel({ ...data, isDeleted: false });
    this.videos.push(doc);
    return doc;
  }
  public async updateUploadSessionState(
    _w: string,
    _v: string,
    _p: UpdateUploadSessionPatch,
  ) {
    return null;
  }
  public async upsertSyncedVideo(data: UpsertSyncedVideoRecord) {
    const doc = new VideoModel({ ...data, isDeleted: false });
    this.videos.push(doc);
    return doc;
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

class InMemoryAuditRepository implements IAuditLogRepository {
  public entries: IAuditLogDocument[] = [];
  public async createEntry(data: CreateAuditLogRecord) {
    const doc = new AuditLogModel({ ...data, createdAt: new Date() });
    this.entries.push(doc);
    return doc;
  }
  public async findById() {
    return null;
  }
  public async findManyByWorkspace(): Promise<AuditLogPage> {
    return { data: [], total: 0, page: 1, limit: 20, totalPages: 0 };
  }
}

describe('Phase 78: Idea Inbox & Viral Scoring API (/api/v1/ai/ideas/inbox & /promote)', () => {
  let app: express.Express;
  let workspaceId: string;
  let channelId: string;
  let runRepo: InMemoryAgentRunRepository;
  let videoRepo: InMemoryVideoRepository;
  let auditRepo: InMemoryAuditRepository;
  let editorToken: string;
  let viewerToken: string;

  beforeEach(async () => {
    const workspaceRepo = new InMemoryWorkspaceRepository();
    const channelRepo = new InMemoryChannelRepository();
    runRepo = new InMemoryAgentRunRepository();
    videoRepo = new InMemoryVideoRepository();
    auditRepo = new InMemoryAuditRepository();

    const ws = await workspaceRepo.createWorkspace({
      name: 'Idea Lab Studio',
      slug: 'idea-lab-studio',
      ownerId: 'editor-78',
      tier: SubscriptionTier.PRO,
      members: [
        { userId: 'editor-78', role: UserRole.EDITOR, joinedAt: new Date() },
        { userId: 'viewer-78', role: UserRole.VIEWER, joinedAt: new Date() },
      ],
      quotaConfig: {
        dailyQuotaLimit: 10000,
        reservedUploadQuota: 6000,
        circuitBreakerPercent: 85,
      },
    });
    workspaceId = String(ws._id);

    const ch = await channelRepo.upsertConnectedChannel({
      workspaceId,
      youtubeChannelId: 'UCphase78chan0000000001',
      metadata: {
        title: 'Engineering Channel',
        description: 'Tech breakdown',
        defaultLanguage: 'en',
        subscriberCount: 50000,
        viewCount: 1500000,
        videoCount: 30,
      },
      quotaBudget: {
        allocatedDailyUnits: 10000,
        usedTodayUnits: 0,
        lastResetDatePst: '2026-12-07',
      },
      credentials: {
        accessTokenEncrypted: {
          iv: 'iv',
          ciphertext: 'ct',
          tag: 'tag',
          encryptedAt: new Date(),
        },
        refreshTokenEncrypted: {
          iv: 'iv',
          ciphertext: 'ct',
          tag: 'tag',
          encryptedAt: new Date(),
        },
        tokenExpiresAt: new Date(Date.now() + 3600_000),
        scopes: [],
      },
    });
    channelId = String(ch._id);

    await runRepo.createRun({
      workspaceId,
      channelId,
      agentType: AgentType.IDEA,
      threadId: 'thread-idea-78',
      checkpointThreadKey: 'cp-idea-78',
      status: 'COMPLETED',
      input: {},
      output: {
        topic: 'Node.js Scaling',
        topPickTitle: 'Why Event Loops Stall Under Burst Traffic',
        candidates: [
          {
            titleHook: 'Cluster vs Worker Threads in Node 22',
            premise: 'Measure tail latency across CPU-heavy workloads.',
            targetFormat: 'SHORTS',
            curiosityScore: 70,
            demandScore: 72,
            noveltyScore: 68,
            ctrPotentialScore: 74,
            rationale: 'Concise performance summary.',
            suggestedKeywords: ['nodejs', 'workers'],
            recommended: false,
          },
          {
            titleHook: 'Why Event Loops Stall Under Burst Traffic',
            premise: 'Real-world flamegraphs of JSON serialization bottlenecks.',
            targetFormat: 'LONG_FORM',
            curiosityScore: 92,
            demandScore: 88,
            noveltyScore: 90,
            ctrPotentialScore: 95,
            rationale: 'High developer demand + visual debugging.',
            suggestedKeywords: ['nodejs', 'event-loop'],
            recommended: true,
          },
        ],
      },
      rawOutput: '{}',
      stepTraces: [],
      tokenUsage: { promptTokens: 50, completionTokens: 120, totalTokens: 170 },
      costUsd: 0.01,
      durationMs: 200,
    });

    const audit = new AuditService(auditRepo);
    const costTracking = new LlmCostTrackingService({
      auditRepo: new InMemoryAiAuditRepository(),
      router: new LlmClientRouter({
        defaultProvider: 'gemini',
        adapters: { gemini: new DeterministicMockLlmProvider() },
      }),
    });
    const prompts = new PromptRegistryService({
      repo: new InMemoryPromptRepository(),
      audit,
    });
    const orchestrator = new AgentOrchestratorService({
      registry: defaultAgentRegistry,
      costTracking,
      prompts,
      runRepo,
      channelRepo,
      videoRepo,
      checkpointer: new WorkspaceScopedCheckpointer(),
      audit,
    });

    const appInstance = express();
    appInstance.use(express.json());
    appInstance.use(requestIdMiddleware);
    appInstance.use(
      '/api/v1/ai',
      createAiRouter(
        new AiController(costTracking),
        createRequireWorkspaceMember(workspaceRepo),
        new PromptController(prompts),
        new AgentController(orchestrator),
      ),
    );
    appInstance.use(errorMiddleware);
    app = appInstance;

    editorToken = signAccessToken({
      sub: 'editor-78',
      email: 'editor@ytstudio.dev',
      role: UserRole.EDITOR,
    });
    viewerToken = signAccessToken({
      sub: 'viewer-78',
      email: 'viewer@ytstudio.dev',
      role: UserRole.VIEWER,
    });
  });

  it('lists scored Idea Inbox candidates sorted descending by composite score and filters by format & minScore', async () => {
    const inboxRes = await request(app)
      .get('/api/v1/ai/ideas/inbox')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);

    expect(inboxRes.status).toBe(200);
    expect(inboxRes.body.data.total).toBe(2);
    expect(inboxRes.body.data.ideas[0].titleHook).toBe(
      'Why Event Loops Stall Under Burst Traffic',
    );
    expect(inboxRes.body.data.ideas[0].compositeScore).toBe(
      computeIdeaCompositeScore({
        curiosityScore: 92,
        demandScore: 88,
        noveltyScore: 90,
        ctrPotentialScore: 95,
      }),
    );

    const filteredRes = await request(app)
      .get('/api/v1/ai/ideas/inbox?format=LONG_FORM&minScore=85&recommendedOnly=true')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);

    expect(filteredRes.status).toBe(200);
    expect(filteredRes.body.data.total).toBe(1);
    expect(filteredRes.body.data.ideas[0].targetFormat).toBe('LONG_FORM');
  });

  it('promotes a scored idea into the Video Pipeline with RBAC and PUBLISHED guardrail checks', async () => {
    const viewerDenied = await request(app)
      .post('/api/v1/ai/ideas/promote')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        channelId,
        title: 'Why Event Loops Stall Under Burst Traffic',
      });
    expect(viewerDenied.status).toBe(403);

    const badPublishPromote = await request(app)
      .post('/api/v1/ai/ideas/promote')
      .set('Authorization', `Bearer ${editorToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        channelId,
        title: 'Why Event Loops Stall Under Burst Traffic',
        targetStatus: VideoPipelineStatus.PUBLISHED,
      });
    expect(badPublishPromote.status).toBe(400);

    const promoteOk = await request(app)
      .post('/api/v1/ai/ideas/promote')
      .set('Authorization', `Bearer ${editorToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        channelId,
        title: 'Why Event Loops Stall Under Burst Traffic',
        description: 'Real-world flamegraphs of JSON serialization bottlenecks.',
        tags: ['nodejs', 'event-loop'],
        targetStatus: VideoPipelineStatus.SCRIPTING,
        sourceRunId: String(runRepo.runs[0]!._id),
      });

    expect(promoteOk.status).toBe(201);
    expect(promoteOk.body.data.promotedFromRunId).toBe(String(runRepo.runs[0]!._id));
    expect(promoteOk.body.data.video.status).toBe(VideoPipelineStatus.SCRIPTING);
    expect(videoRepo.videos).toHaveLength(1);
    expect(
      auditRepo.entries.some(
        (e) => e.metadata?.['event'] === 'IDEA_PROMOTED_TO_PIPELINE',
      ),
    ).toBe(true);
  });
});
