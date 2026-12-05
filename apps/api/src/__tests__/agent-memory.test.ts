import { beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import {
  AgentType,
  SubscriptionTier,
  UserRole,
  type AiUsageSummaryQueryInput,
  type ListAgentMemoriesQueryInput,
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
  AgentMemoryModel,
  type IAgentMemoryDocument,
} from '../models/agent-memory.model.js';
import {
  AgentRunModel,
  type IAgentRunDocument,
} from '../models/agent-run.model.js';
import {
  AiGenerationAuditModel,
  type IAiGenerationAuditDocument,
} from '../models/ai-generation-audit.model.js';
import { AuditLogModel, type IAuditLogDocument } from '../models/audit-log.model.js';
import {
  ChannelBrandVoiceModel,
  type IChannelBrandVoiceDocument,
} from '../models/channel-brand-voice.model.js';
import { ChannelModel, type IChannelDocument } from '../models/channel.model.js';
import {
  PromptTemplateModel,
  type IPromptTemplateDocument,
} from '../models/prompt-template.model.js';
import { type IVideoDocument } from '../models/video.model.js';
import { WorkspaceModel, type IWorkspaceDocument } from '../models/workspace.model.js';
import {
  type IAgentMemoryRepository,
  type UpsertAgentMemoryRecord,
} from '../repositories/agent-memory.repository.js';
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
  type IChannelBrandVoiceRepository,
  type UpsertChannelBrandVoiceRecord,
} from '../repositories/channel-brand-voice.repository.js';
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
import { AgentMemoryController } from '../controllers/agent-memory.controller.js';
import { AgentController } from '../controllers/agent.controller.js';
import { AiController } from '../controllers/ai.controller.js';
import { PromptController } from '../controllers/prompt.controller.js';
import { errorMiddleware } from '../middlewares/error.middleware.js';
import { requestIdMiddleware } from '../middlewares/request-id.middleware.js';
import { createRequireWorkspaceMember } from '../middlewares/workspace.middleware.js';
import { createAiRouter } from '../routes/ai.routes.js';
import { AgentMemoryService } from '../services/agent-memory.service.js';
import { AgentOrchestratorService } from '../services/agent-orchestrator.service.js';
import { AuditService } from '../services/audit.service.js';
import { LlmCostTrackingService } from '../services/llm-cost-tracking.service.js';
import { PromptRegistryService } from '../services/prompt-registry.service.js';
import { signAccessToken } from '../utils/jwt.js';

class InMemoryBrandVoiceRepository implements IChannelBrandVoiceRepository {
  public docs: IChannelBrandVoiceDocument[] = [];
  public async findByChannelInWorkspace(workspaceId: string, channelId: string) {
    return (
      this.docs.find(
        (d) =>
          d.workspaceId === workspaceId &&
          d.channelId === channelId &&
          !d.isDeleted,
      ) ?? null
    );
  }
  public async upsertByChannelInWorkspace(data: UpsertChannelBrandVoiceRecord) {
    const existing = await this.findByChannelInWorkspace(data.workspaceId, data.channelId);
    if (existing) {
      existing.voiceTone = data.voiceTone;
      if (data.targetAudience !== undefined) existing.targetAudience = data.targetAudience;
      if (data.corePillars !== undefined) existing.corePillars = data.corePillars;
      if (data.forbiddenPhrases !== undefined) {
        existing.forbiddenPhrases = data.forbiddenPhrases;
      }
      if (data.preferredCtaStyle !== undefined) {
        existing.preferredCtaStyle = data.preferredCtaStyle;
      }
      if (data.signatureHooks !== undefined) existing.signatureHooks = data.signatureHooks;
      if (data.brandColors !== undefined) existing.brandColors = data.brandColors;
      if (data.customInstructions !== undefined) {
        existing.customInstructions = data.customInstructions;
      }
      existing.updatedAt = new Date();
      return existing;
    }
    const created = new ChannelBrandVoiceModel({
      ...data,
      isDeleted: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    this.docs.push(created);
    return created;
  }
  public async softDeleteByChannelInWorkspace(workspaceId: string, channelId: string) {
    const existing = await this.findByChannelInWorkspace(workspaceId, channelId);
    if (!existing) return null;
    existing.isDeleted = true;
    existing.deletedAt = new Date();
    return existing;
  }
}

class InMemoryAgentMemoryRepository implements IAgentMemoryRepository {
  public memories: IAgentMemoryDocument[] = [];
  public async upsertMemory(data: UpsertAgentMemoryRecord) {
    const existing = this.memories.find(
      (m) =>
        m.workspaceId === data.workspaceId &&
        m.channelId === data.channelId &&
        m.scope === data.scope &&
        m.kind === data.kind &&
        m.key === data.key &&
        !m.isDeleted,
    );
    if (existing) {
      existing.content = data.content;
      existing.importance = data.importance;
      existing.tags = data.tags;
      existing.sourceRunId = data.sourceRunId;
      existing.expiresAt = data.expiresAt;
      existing.updatedAt = new Date();
      return existing;
    }
    const created = new AgentMemoryModel({
      ...data,
      accessCount: 0,
      isDeleted: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    this.memories.push(created);
    return created;
  }
  public async findByIdInWorkspace(workspaceId: string, memoryId: string) {
    return (
      this.memories.find(
        (m) =>
          String(m._id) === memoryId &&
          m.workspaceId === workspaceId &&
          !m.isDeleted,
      ) ?? null
    );
  }
  public async listByWorkspace(
    workspaceId: string,
    query: Partial<ListAgentMemoriesQueryInput> = {},
  ): Promise<PaginatedResult<IAgentMemoryDocument>> {
    const now = Date.now();
    const filtered = this.memories
      .filter((m) => {
        if (m.workspaceId !== workspaceId || m.isDeleted) return false;
        if (m.expiresAt && m.expiresAt.getTime() <= now) return false;
        if (query.channelId && m.channelId !== query.channelId) return false;
        if (query.scope && m.scope !== query.scope) return false;
        if (query.kind && m.kind !== query.kind) return false;
        if (query.search) {
          const needle = query.search.toLowerCase();
          const hay = `${m.key} ${m.content} ${m.tags.join(' ')}`.toLowerCase();
          if (!hay.includes(needle)) return false;
        }
        return true;
      })
      .sort((a, b) => b.importance - a.importance);

    return {
      data: filtered,
      total: filtered.length,
      page: query.page ?? 1,
      limit: query.limit ?? 20,
      totalPages: 1,
    };
  }
  public async findRelevantForRun(params: {
    workspaceId: string;
    channelId?: string;
    videoId?: string;
    limit?: number;
  }) {
    const now = Date.now();
    return this.memories
      .filter((m) => {
        if (m.workspaceId !== params.workspaceId || m.isDeleted) return false;
        if (m.expiresAt && m.expiresAt.getTime() <= now) return false;
        if (m.scope === 'WORKSPACE') return true;
        if (m.scope === 'CHANNEL' && params.channelId && m.channelId === params.channelId) {
          return true;
        }
        if (m.scope === 'VIDEO' && params.videoId && m.videoId === params.videoId) {
          return true;
        }
        return false;
      })
      .sort((a, b) => b.importance - a.importance)
      .slice(0, params.limit ?? 6);
  }
  public async recordAccess(workspaceId: string, memoryIds: readonly string[]) {
    for (const id of memoryIds) {
      const doc = this.memories.find(
        (m) => String(m._id) === id && m.workspaceId === workspaceId && !m.isDeleted,
      );
      if (doc) {
        doc.accessCount += 1;
        doc.lastAccessedAt = new Date();
      }
    }
  }
  public async softDeleteInWorkspace(workspaceId: string, memoryId: string) {
    const doc = await this.findByIdInWorkspace(workspaceId, memoryId);
    if (!doc) return null;
    doc.isDeleted = true;
    doc.deletedAt = new Date();
    return doc;
  }
}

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
  public async listByWorkspace(): Promise<PaginatedResult<IAgentRunDocument>> {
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
  public async listByWorkspace(): Promise<PaginatedResult<IAiGenerationAuditDocument>> {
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
    _w: string,
    _f: ListVideosFilter = {},
  ): Promise<PaginatedResult<IVideoDocument>> {
    return { data: [], total: 0, page: 1, limit: 20, totalPages: 1 };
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

describe('Phase 61: Agent memory + channel brand voice API', () => {
  let app: express.Express;
  let auditRepo: InMemoryAiGenerationAuditRepository;
  let memoryRepo: InMemoryAgentMemoryRepository;
  let workspaceId: string;
  let channelId: string;
  let editorToken: string;
  let viewerToken: string;

  beforeEach(async () => {
    const runRepo = new InMemoryAgentRunRepository();
    auditRepo = new InMemoryAiGenerationAuditRepository();
    const promptRepo = new InMemoryPromptTemplateRepository();
    const channelRepo = new InMemoryChannelRepository();
    const videoRepo = new InMemoryVideoRepository();
    const workspaceRepo = new InMemoryWorkspaceRepository();
    const auditLogRepo = new InMemoryAuditLogRepository();
    const brandVoiceRepo = new InMemoryBrandVoiceRepository();
    memoryRepo = new InMemoryAgentMemoryRepository();

    const ws = await workspaceRepo.createWorkspace({
      name: 'Brand Memory Studio',
      slug: 'brand-memory-studio',
      ownerId: 'owner-61',
      tier: SubscriptionTier.PRO,
      members: [
        { userId: 'editor-61', role: UserRole.EDITOR, joinedAt: new Date() },
        { userId: 'viewer-61', role: UserRole.VIEWER, joinedAt: new Date() },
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
      youtubeChannelId: 'UCbrand61000000000000001',
      metadata: {
        title: 'Distributed Systems Daily',
        description: 'Engineering breakdowns',
        country: 'US',
      },
      isDeleted: false,
    });
    channelRepo.channels.push(channel);
    channelId = String(channel._id);

    const anthropicMock = new DeterministicMockLlmProvider({
      provider: 'anthropic',
      responder: async () => ({
        content: JSON.stringify({
          hook: {
            openingLine: 'In production, unindexed foreign keys lock tables for seconds.',
            estimatedSeconds: 15,
          },
          sections: [
            {
              heading: 'Lock Queue Mechanics',
              spokenScript:
                'Every sequential scan holds shared row locks while migrations queue behind long queries.',
            },
          ],
          bRollCues: [],
          closingCta: {
            ctaType: 'NEXT_VIDEO',
            spokenLine: 'Check our index benchmark repo next.',
          },
        }),
        tokenUsage: { promptTokens: 150, completionTokens: 90, totalTokens: 240 },
      }),
    });

    const geminiMock = new DeterministicMockLlmProvider({
      provider: 'gemini',
      responder: async () => ({
        content: JSON.stringify({
          niche: 'PostgreSQL Internals',
          executiveSummary: 'Creators are pivoting toward zero-downtime Postgres migration case studies.',
          trendingAngles: [
            {
              title: 'Zero-Downtime Schema Migrations',
              angleType: 'TRENDING',
              momentumScore: 89,
              difficulty: 'MEDIUM',
              hookThesis: 'Online lock-safe DDL steps',
              targetKeywords: ['postgres lock_timeout'],
            },
          ],
          competitorGaps: [],
          searchKeywords: [
            { keyword: 'postgres lock timeout', intent: 'TUTORIAL', priority: 'HIGH' },
          ],
        }),
        tokenUsage: { promptTokens: 120, completionTokens: 80, totalTokens: 200 },
      }),
    });

    const llmRouter = new LlmClientRouter({
      defaultProvider: 'gemini',
      adapters: { anthropic: anthropicMock, gemini: geminiMock },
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
    const memoryService = new AgentMemoryService({
      brandVoiceRepo,
      memoryRepo,
      channelRepo,
      videoRepo,
      audit: auditService,
    });
    const orchestrator = new AgentOrchestratorService({
      registry: defaultAgentRegistry,
      costTracking,
      prompts: promptService,
      runRepo,
      channelRepo,
      videoRepo,
      memoryService,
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
        new AgentMemoryController(memoryService),
      ),
    );
    appInstance.use(errorMiddleware);
    app = appInstance;

    editorToken = signAccessToken({
      sub: 'editor-61',
      email: 'editor@ytstudio.local',
      role: UserRole.EDITOR,
    });
    viewerToken = signAccessToken({
      sub: 'viewer-61',
      email: 'viewer@ytstudio.local',
      role: UserRole.VIEWER,
    });
  });

  it('manages channel Brand Voice & Memory entries and auto-injects + distills them across agent runs', async () => {
    const putVoice = await request(app)
      .put(`/api/v1/ai/channels/${channelId}/brand-voice`)
      .set('Authorization', `Bearer ${editorToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        voiceTone: 'blunt principal database engineer',
        targetAudience: 'Backend Architects',
        corePillars: ['Postgres', 'Distributed Systems'],
        forbiddenPhrases: ['smash subscribe', 'magic bullet'],
        preferredCtaStyle: 'Direct link to production checklist',
      });
    expect(putVoice.status).toBe(200);
    expect(putVoice.body.data.profile.voiceTone).toBe('blunt principal database engineer');

    const getVoice = await request(app)
      .get(`/api/v1/ai/channels/${channelId}/brand-voice`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);
    expect(getVoice.status).toBe(200);
    expect(getVoice.body.data.profile.targetAudience).toBe('Backend Architects');

    const memRes = await request(app)
      .post('/api/v1/ai/memories')
      .set('Authorization', `Bearer ${editorToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        channelId,
        scope: 'CHANNEL',
        kind: 'AUDIENCE_INSIGHT',
        key: 'audience-stack',
        content: 'Viewers prefer RDS + Aurora real-world examples over toys',
        importance: 0.95,
        tags: ['rds', 'aurora'],
      });
    expect(memRes.status).toBe(201);
    const createdMemoryId = memRes.body.data.memory.id;

    // Script Agent run inherits channel brand voice + saved memory automatically
    const scriptRes = await request(app)
      .post('/api/v1/ai/scripts')
      .set('Authorization', `Bearer ${editorToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        channelId,
        videoTitle: 'Index Creation Without Table Locks',
      });
    expect(scriptRes.status).toBe(201);
    expect(auditRepo.audits[0]?.promptSnapshot).toContain('blunt principal database engineer');
    expect(auditRepo.audits[0]?.promptSnapshot).toContain('Avoid phrases: smash subscribe');
    expect(auditRepo.audits[0]?.promptSnapshot).toContain('Viewers prefer RDS + Aurora real-world examples');
    expect(memoryRepo.memories[0]?.accessCount).toBe(1);

    // Research Agent run automatically distills executive summary into long-term channel memory
    const researchRes = await request(app)
      .post('/api/v1/ai/research')
      .set('Authorization', `Bearer ${editorToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        channelId,
        niche: 'PostgreSQL Internals',
      });
    expect(researchRes.status).toBe(201);

    const listMem = await request(app)
      .get(`/api/v1/ai/memories?channelId=${channelId}`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);
    expect(listMem.status).toBe(200);
    expect(listMem.body.data).toHaveLength(2);
    expect(
      listMem.body.data.some((m: { key: string; agentType?: string }) =>
        m.key.startsWith('latest-research-') && m.agentType === AgentType.RESEARCH,
      ),
    ).toBe(true);

    // Delete manual memory entry cleanly
    const delMem = await request(app)
      .delete(`/api/v1/ai/memories/${createdMemoryId}`)
      .set('Authorization', `Bearer ${editorToken}`)
      .set('x-workspace-id', workspaceId);
    expect(delMem.status).toBe(200);
    expect(delMem.body.data.deleted).toBe(true);
  });

  it('enforces 404 on unknown channel/memory, 403 RBAC for VIEWER writes, and 400 validation errors', async () => {
    const missingChannel = await request(app)
      .get('/api/v1/ai/channels/000000000000000000000000/brand-voice')
      .set('Authorization', `Bearer ${editorToken}`)
      .set('x-workspace-id', workspaceId);
    expect(missingChannel.status).toBe(404);

    const viewerPut = await request(app)
      .put(`/api/v1/ai/channels/${channelId}/brand-voice`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({ voiceTone: 'blocked' });
    expect(viewerPut.status).toBe(403);

    const viewerPostMem = await request(app)
      .post('/api/v1/ai/memories')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({ key: 'k1', content: 'content' });
    expect(viewerPostMem.status).toBe(403);

    const invalidVoice = await request(app)
      .put(`/api/v1/ai/channels/${channelId}/brand-voice`)
      .set('Authorization', `Bearer ${editorToken}`)
      .set('x-workspace-id', workspaceId)
      .send({ voiceTone: 'x' });
    expect(invalidVoice.status).toBe(400);

    const missingMemDel = await request(app)
      .delete('/api/v1/ai/memories/000000000000000000000000')
      .set('Authorization', `Bearer ${editorToken}`)
      .set('x-workspace-id', workspaceId);
    expect(missingMemDel.status).toBe(404);
  });
});
