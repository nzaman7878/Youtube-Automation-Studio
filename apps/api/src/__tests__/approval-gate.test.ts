import { beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import {
  AgentType,
  AuditAction,
  SubscriptionTier,
  UserRole,
  type AiUsageSummaryQueryInput,
  type ListAgentRunsQueryInput,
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
import { type IVideoDocument } from '../models/video.model.js';
import { WorkspaceModel, type IWorkspaceDocument } from '../models/workspace.model.js';
import {
  type CreateAgentRunRecord,
  type IAgentRunRepository,
  type UpdateAgentRunApprovalPatch,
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
    workspaceId: string,
    query: Partial<ListAgentRunsQueryInput> = {},
  ): Promise<PaginatedResult<IAgentRunDocument>> {
    const filtered = this.runs.filter((r) => {
      if (r.workspaceId !== workspaceId || r.isDeleted) return false;
      if (query.status && r.status !== query.status) return false;
      if (query.agentType && r.agentType !== query.agentType) return false;
      if (query.channelId && r.channelId !== query.channelId) return false;
      if (query.videoId && r.videoId !== query.videoId) return false;
      return true;
    });
    return {
      data: filtered,
      total: filtered.length,
      page: query.page ?? 1,
      limit: query.limit ?? 20,
      totalPages: 1,
    };
  }
  public async updateApprovalDecision(
    workspaceId: string,
    runId: string,
    patch: UpdateAgentRunApprovalPatch,
  ) {
    const existing = await this.findByIdInWorkspace(workspaceId, runId);
    if (!existing) return null;
    existing.status = patch.status;
    if (patch.output !== undefined) existing.output = patch.output;
    if (patch.stepTraces !== undefined) existing.stepTraces = patch.stepTraces;
    existing.approval = patch.approval;
    existing.updatedAt = new Date();
    return existing;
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

describe('Phase 62: Human-in-the-loop approval gates API', () => {
  let app: express.Express;
  let auditRepo: InMemoryAiGenerationAuditRepository;
  let auditLogRepo: InMemoryAuditLogRepository;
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
    auditLogRepo = new InMemoryAuditLogRepository();

    const ws = await workspaceRepo.createWorkspace({
      name: 'Approval Studio',
      slug: 'approval-studio',
      ownerId: 'owner-62',
      tier: SubscriptionTier.PRO,
      members: [
        { userId: 'editor-62', role: UserRole.EDITOR, joinedAt: new Date() },
        { userId: 'viewer-62', role: UserRole.VIEWER, joinedAt: new Date() },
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
      youtubeChannelId: 'UCapproval6200000000001',
      metadata: {
        title: 'Production Ops Lab',
        description: 'Infra workflows',
        country: 'US',
      },
      isDeleted: false,
    });
    channelRepo.channels.push(channel);
    channelId = String(channel._id);

    const openaiMock = new DeterministicMockLlmProvider({
      provider: 'openai',
      responder: async (req) => {
        const prompt = req.messages[0]?.content ?? '';
        const revised = prompt.includes('Keep title short');
        return {
          content: JSON.stringify({
            titleVariants: [
              {
                title: revised
                  ? 'Zero-Downtime Postgres Upgrades'
                  : 'Complete Guide to Upgrading PostgreSQL Databases With Logical Replication Safely',
                angle: 'HOW_TO',
                ctrScore: revised ? 92 : 84,
              },
            ],
            description:
              'Practical Postgres logical replication upgrade checklist for zero downtime.',
            tags: ['postgres upgrade', 'logical replication'],
          }),
          tokenUsage: { promptTokens: 150, completionTokens: 80, totalTokens: 230 },
        };
      },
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
      sub: 'editor-62',
      email: 'editor@ytstudio.local',
      role: UserRole.EDITOR,
    });
    viewerToken = signAccessToken({
      sub: 'viewer-62',
      email: 'viewer@ytstudio.local',
      role: UserRole.VIEWER,
    });
  });

  it('pauses runs at AWAITING_APPROVAL, handles APPROVE (with schema-checked edits), REQUEST_REVISION, and REJECT', async () => {
    // 1. Trigger SEO run gated by HITL approval
    const startRes = await request(app)
      .post('/api/v1/ai/seo')
      .set('Authorization', `Bearer ${editorToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        channelId,
        videoTitle: 'Postgres Upgrades Without Downtime',
        primaryKeyword: 'postgres upgrade',
        requireApproval: true,
      });

    expect(startRes.status).toBe(201);
    const initialRun = startRes.body.data.run;
    expect(initialRun.status).toBe('AWAITING_APPROVAL');
    expect(initialRun.approval.status).toBe('PENDING');

    // 2. List pending approvals
    const pendingRes = await request(app)
      .get('/api/v1/ai/approvals/pending')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);
    expect(pendingRes.status).toBe(200);
    expect(pendingRes.body.data).toHaveLength(1);
    expect(pendingRes.body.data[0].id).toBe(initialRun.id);

    // 3. Request revision -> spawns linked follow-up run also paused for approval
    const revRes = await request(app)
      .post(`/api/v1/ai/runs/${initialRun.id}/decision`)
      .set('Authorization', `Bearer ${editorToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        decision: 'REQUEST_REVISION',
        note: 'Title exceeds CTR ideal width',
        revisionInstructions: 'Keep title short under 35 characters.',
      });

    expect(revRes.status).toBe(200);
    expect(revRes.body.data.run.status).toBe('CANCELLED');
    expect(revRes.body.data.run.approval.status).toBe('REVISION_REQUESTED');
    const revisedRun = revRes.body.data.revisedRun;
    expect(revisedRun).toBeDefined();
    expect(revisedRun.status).toBe('AWAITING_APPROVAL');
    expect(revisedRun.output.recommendedTitle).toBe('Zero-Downtime Postgres Upgrades');
    expect(revRes.body.data.run.approval.resumedRunId).toBe(revisedRun.id);
    expect(auditRepo.audits[1]?.promptSnapshot).toContain('Keep title short under 35 characters.');

    // 4. Approve the revised run with a schema-validated human edit
    const editedOutput = {
      ...revisedRun.output,
      recommendedTitle: 'Postgres Upgrades Zero Downtime',
    };
    const approveRes = await request(app)
      .post(`/api/v1/ai/runs/${revisedRun.id}/decision`)
      .set('Authorization', `Bearer ${editorToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        decision: 'APPROVE',
        note: 'Approved with final headline tweak',
        editedOutput,
      });

    expect(approveRes.status).toBe(200);
    expect(approveRes.body.data.run.status).toBe('COMPLETED');
    expect(approveRes.body.data.run.approval.status).toBe('APPROVED');
    expect(approveRes.body.data.run.approval.reviewedByUserId).toBe('editor-62');
    expect(approveRes.body.data.run.output.recommendedTitle).toBe(
      'Postgres Upgrades Zero Downtime',
    );
    expect(auditLogRepo.entries.some((e) => e.action === AuditAction.APPROVE)).toBe(true);

    // 5. No pending approvals remain
    const afterPending = await request(app)
      .get('/api/v1/ai/approvals/pending')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);
    expect(afterPending.status).toBe(200);
    expect(afterPending.body.data).toHaveLength(0);

    // 6. Test REJECT workflow on a separate gated run
    const toRejectRes = await request(app)
      .post('/api/v1/ai/seo')
      .set('Authorization', `Bearer ${editorToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        videoTitle: 'Temp Draft',
        primaryKeyword: 'postgres',
        requireApproval: true,
      });
    const rejectRunId = toRejectRes.body.data.run.id;

    const rejectRes = await request(app)
      .post(`/api/v1/ai/runs/${rejectRunId}/decision`)
      .set('Authorization', `Bearer ${editorToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        decision: 'REJECT',
        note: 'Topic superseded by incident postmortem',
      });
    expect(rejectRes.status).toBe(200);
    expect(rejectRes.body.data.run.status).toBe('CANCELLED');
    expect(rejectRes.body.data.run.approval.status).toBe('REJECTED');
    expect(auditLogRepo.entries.some((e) => e.action === AuditAction.REJECT)).toBe(true);
  });

  it('enforces 409 on double decision, 400 on invalid edits/missing revisionInstructions, 403 RBAC, and 404', async () => {
    const startRes = await request(app)
      .post('/api/v1/ai/runs')
      .set('Authorization', `Bearer ${editorToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        agentType: AgentType.SEO,
        requireApproval: true,
        input: {
          videoTitle: 'Quick Checklist',
          primaryKeyword: 'postgres',
          summary: 'Checklist summary',
        },
      });
    const runId = startRes.body.data.run.id;

    // Missing revisionInstructions -> 400
    const badRevRes = await request(app)
      .post(`/api/v1/ai/runs/${runId}/decision`)
      .set('Authorization', `Bearer ${editorToken}`)
      .set('x-workspace-id', workspaceId)
      .send({ decision: 'REQUEST_REVISION' });
    expect(badRevRes.status).toBe(400);

    // Invalid editedOutput violating SeoAgentOutputSchema -> 400 without mutating status
    const badEditRes = await request(app)
      .post(`/api/v1/ai/runs/${runId}/decision`)
      .set('Authorization', `Bearer ${editorToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        decision: 'APPROVE',
        editedOutput: { titleVariants: [] },
      });
    expect(badEditRes.status).toBe(400);

    // VIEWER cannot decide -> 403
    const viewerDecision = await request(app)
      .post(`/api/v1/ai/runs/${runId}/decision`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({ decision: 'APPROVE' });
    expect(viewerDecision.status).toBe(403);

    // Approve once -> 200, second decision -> 409 Conflict
    const approveOnce = await request(app)
      .post(`/api/v1/ai/runs/${runId}/decision`)
      .set('Authorization', `Bearer ${editorToken}`)
      .set('x-workspace-id', workspaceId)
      .send({ decision: 'APPROVE' });
    expect(approveOnce.status).toBe(200);

    const approveTwice = await request(app)
      .post(`/api/v1/ai/runs/${runId}/decision`)
      .set('Authorization', `Bearer ${editorToken}`)
      .set('x-workspace-id', workspaceId)
      .send({ decision: 'REJECT' });
    expect(approveTwice.status).toBe(409);

    // Unknown runId -> 404
    const missingRun = await request(app)
      .post('/api/v1/ai/runs/000000000000000000000000/decision')
      .set('Authorization', `Bearer ${editorToken}`)
      .set('x-workspace-id', workspaceId)
      .send({ decision: 'APPROVE' });
    expect(missingRun.status).toBe(404);
  });
});
