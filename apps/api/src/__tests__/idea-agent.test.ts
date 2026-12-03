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
  public async findByIdInWorkspace() {
    return null;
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

describe('Phase 53: Idea generation agent API (/api/v1/ai/ideas)', () => {
  let app: express.Express;
  let runRepo: InMemoryAgentRunRepository;
  let auditRepo: InMemoryAiGenerationAuditRepository;
  let workspaceRepo: InMemoryWorkspaceRepository;
  let workspaceId: string;
  let channelId: string;
  let editorToken: string;
  let viewerToken: string;

  beforeEach(async () => {
    runRepo = new InMemoryAgentRunRepository();
    auditRepo = new InMemoryAiGenerationAuditRepository();
    const channelRepo = new InMemoryChannelRepository();
    const videoRepo = new InMemoryVideoRepository();
    workspaceRepo = new InMemoryWorkspaceRepository();

    const auditLog = new AuditService(new InMemoryAuditLogRepository());
    const promptService = new PromptRegistryService({
      repo: new InMemoryPromptTemplateRepository(),
      audit: auditLog,
    });

    const router = new LlmClientRouter({
      defaultProvider: 'gemini',
      adapters: {
        gemini: new DeterministicMockLlmProvider({
          provider: 'gemini',
          responder: async () => ({
            content: JSON.stringify({
              topic: 'Redis Architecture for Makers',
              candidates: [
                {
                  titleHook: 'Redis Pub/Sub Deep Dive',
                  premise: 'How Pub/Sub scales SSE',
                  curiosityScore: 70,
                  demandScore: 72,
                  noveltyScore: 68,
                  rationale: 'Solid systems walkthrough',
                },
                {
                  titleHook: 'The Hidden Redis Eviction Trap That Deletes BullMQ Jobs',
                  premise: 'Why volatile-lru breaks background queues & noeviction fixes it',
                  curiosityScore: 95,
                  demandScore: 85,
                  noveltyScore: 90,
                  rationale: 'Urgent production reliability hook',
                  suggestedKeywords: ['redis noeviction bullmq'],
                },
              ],
            }),
            tokenUsage: { promptTokens: 310, completionTokens: 160, totalTokens: 470 },
          }),
        }),
      },
    });

    const costTracking = new LlmCostTrackingService({ router, auditRepo });
    const orchestrator = new AgentOrchestratorService({
      registry: defaultAgentRegistry,
      costTracking,
      prompts: promptService,
      runRepo,
      channelRepo,
      videoRepo,
      checkpointer: new WorkspaceScopedCheckpointer(),
      audit: auditLog,
    });

    const defaultQuotaConfig = {
      dailyQuotaLimit: 10000,
      reservedUploadQuota: 6000,
      circuitBreakerPercent: 85,
    };
    const ws = await workspaceRepo.createWorkspace({
      name: 'Idea Studio',
      slug: 'idea-studio',
      ownerId: 'user-editor',
      tier: SubscriptionTier.PRO,
      members: [
        { userId: 'user-editor', role: UserRole.EDITOR, joinedAt: new Date() },
        { userId: 'user-viewer', role: UserRole.VIEWER, joinedAt: new Date() },
      ],
      quotaConfig: defaultQuotaConfig,
    });
    workspaceId = String(ws._id);

    const ch = new ChannelModel({
      workspaceId,
      youtubeChannelId: 'UCabcdef1234567890123456',
      metadata: {
        title: 'Infra Unpacked',
        description: 'Distributed systems',
        subscriberCount: 80000,
        videoCount: 45,
        viewCount: 2400000,
      },
      quotaBudget: defaultQuotaConfig,
      credentials: {
        encryptedAccessToken: 'enc',
        encryptedRefreshToken: 'enc',
        tokenType: 'Bearer',
        expiresAt: new Date(Date.now() + 3600_000),
        scopes: [],
      },
    });
    channelRepo.channels.push(ch);
    channelId = String(ch._id);

    videoRepo.videos.push(
      new VideoModel({
        workspaceId,
        channelId,
        status: VideoPipelineStatus.PUBLISHED,
        metadata: {
          title: 'Kafka vs RabbitMQ in 2026',
          description: 'Queues',
          tags: ['kafka'],
          categoryId: '28',
          privacyStatus: PrivacyStatus.PUBLIC,
        },
      }),
    );

    editorToken = signAccessToken({
      sub: 'user-editor',
      email: 'editor@studio.dev',
      role: UserRole.EDITOR,
    });
    viewerToken = signAccessToken({
      sub: 'user-viewer',
      email: 'viewer@studio.dev',
      role: UserRole.VIEWER,
    });

    app = express();
    app.use(requestIdMiddleware);
    app.use(express.json());
    app.use(
      '/api/v1/ai',
      createAiRouter(
        new AiController(costTracking),
        createRequireWorkspaceMember(workspaceRepo),
        new PromptController(promptService),
        new AgentController(orchestrator),
      ),
    );
    app.use(errorMiddleware);
  });

  it('chains upstream researchRunId + channel video history into Idea scoring and returns ranked candidates', async () => {
    const seededResearch = await runRepo.createRun({
      workspaceId,
      channelId,
      agentType: AgentType.RESEARCH,
      stage: VideoPipelineStatus.RESEARCH,
      threadId: 'res-seed-1',
      checkpointThreadKey: `ws:${workspaceId}:res-seed-1`,
      status: 'COMPLETED',
      input: { niche: 'Redis' },
      output: {
        executiveSummary: 'Creators overlook Redis noeviction outages with BullMQ',
        trendingAngles: [{ title: 'Redis noeviction vs LRU traps' }],
      },
      rawOutput: '{}',
      stepTraces: [],
      tokenUsage: { promptTokens: 100, completionTokens: 50, totalTokens: 150 },
      costUsd: 0.001,
      durationMs: 250,
    });

    const res = await request(app)
      .post('/api/v1/ai/ideas')
      .set('Authorization', `Bearer ${editorToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        channelId,
        researchRunId: String(seededResearch._id),
        topic: 'Redis Architecture for Makers',
        brandVoice: 'sharp systems deep-dives',
        count: 2,
      });

    expect(res.status).toBe(201);
    const run = res.body.data.run;
    expect(run.agentType).toBe(AgentType.IDEA);
    expect(run.status).toBe('COMPLETED');
    expect(run.output.topPickTitle).toBe(
      'The Hidden Redis Eviction Trap That Deletes BullMQ Jobs',
    );
    expect(run.output.candidates[0].ctrPotentialScore).toBe(91); // 95*0.45 + 85*0.35 + 90*0.2 = 90.5 -> 91
    expect(run.output.candidates[0].recommended).toBe(true);

    // Audit prompt snapshot includes both upstream research insight & existing upload avoidance
    expect(auditRepo.audits[0]?.promptSnapshot).toContain(
      'Creators overlook Redis noeviction outages with BullMQ',
    );
    expect(auditRepo.audits[0]?.promptSnapshot).toContain('Kafka vs RabbitMQ in 2026');
  });

  it('returns 404 for missing researchRunId and enforces VIEWER RBAC (403) + validation (400)', async () => {
    const missingRef = await request(app)
      .post('/api/v1/ai/ideas')
      .set('Authorization', `Bearer ${editorToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        topic: 'Node.js Event Loop',
        researchRunId: 'does-not-exist',
      });
    expect(missingRef.status).toBe(404);

    const forbidden = await request(app)
      .post('/api/v1/ai/ideas')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({ topic: 'Node.js Event Loop' });
    expect(forbidden.status).toBe(403);

    const badReq = await request(app)
      .post('/api/v1/ai/ideas')
      .set('Authorization', `Bearer ${editorToken}`)
      .set('x-workspace-id', workspaceId)
      .send({ topic: 'a' });
    expect(badReq.status).toBe(400);
  });
});
