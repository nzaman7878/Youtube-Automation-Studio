import { beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import {
  AgentType,
  SubscriptionTier,
  UserRole,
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
import {
  PromptTemplateModel,
  type IPromptTemplateDocument,
} from '../models/prompt-template.model.js';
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
  type CreatePromptTemplateRecord,
  type IPromptTemplateRepository,
} from '../repositories/prompt-template.repository.js';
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
  public async createRun(data: CreateAgentRunRecord): Promise<IAgentRunDocument> {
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
      if (query.agentType && r.agentType !== query.agentType) return false;
      if (query.status && r.status !== query.status) return false;
      if (query.channelId && r.channelId !== query.channelId) return false;
      if (query.videoId && r.videoId !== query.videoId) return false;
      if (query.threadId && r.threadId !== query.threadId) return false;
      return true;
    });
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const start = (page - 1) * limit;
    return {
      data: filtered.slice(start, start + limit),
      total: filtered.length,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(filtered.length / limit)),
    };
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
    workspaceId: string,
    query: Partial<ListAiAuditsQueryInput> = {},
  ): Promise<PaginatedResult<IAiGenerationAuditDocument>> {
    const filtered = this.audits.filter(
      (a) => a.workspaceId === workspaceId && !a.isDeleted,
    );
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    return {
      data: filtered,
      total: filtered.length,
      page,
      limit,
      totalPages: 1,
    };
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
    const doc = new PromptTemplateModel({
      ...data,
      isDeleted: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    this.templates.push(doc);
    return doc;
  }
  public async findByIdInWorkspace(workspaceId: string, templateId: string) {
    return (
      this.templates.find(
        (t) => String(t._id) === templateId && t.workspaceId === workspaceId && !t.isDeleted,
      ) ?? null
    );
  }
  public async findByKeyInWorkspace(workspaceId: string, key: string) {
    return (
      this.templates.find(
        (t) => t.workspaceId === workspaceId && t.key === key && !t.isDeleted,
      ) ?? null
    );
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

describe('Phase 51: API LangGraph agent orchestration (/api/v1/ai/agents & /runs)', () => {
  let app: express.Express;
  let runRepo: InMemoryAgentRunRepository;
  let auditRepo: InMemoryAiGenerationAuditRepository;
  let promptService: PromptRegistryService;
  let workspaceRepo: InMemoryWorkspaceRepository;
  let workspaceId: string;
  let editorToken: string;
  let viewerToken: string;
  let outsiderToken: string;

  beforeEach(async () => {
    runRepo = new InMemoryAgentRunRepository();
    auditRepo = new InMemoryAiGenerationAuditRepository();
    const promptRepo = new InMemoryPromptTemplateRepository();
    workspaceRepo = new InMemoryWorkspaceRepository();
    const auditLogService = new AuditService(new InMemoryAuditLogRepository());

    promptService = new PromptRegistryService({
      repo: promptRepo,
      audit: auditLogService,
    });

    const router = new LlmClientRouter({
      defaultProvider: 'gemini',
      fallbackOrder: ['gemini', 'openai'],
      adapters: {
        gemini: new DeterministicMockLlmProvider({
          provider: 'gemini',
          responder: async () => ({
            content: JSON.stringify({
              trendingAngles: ['LangGraph + BullMQ Workers'],
              searchKeywords: ['langgraph bullmq workers'],
            }),
            tokenUsage: {
              promptTokens: 400,
              completionTokens: 120,
              totalTokens: 520,
            },
          }),
        }),
        openai: new DeterministicMockLlmProvider({ provider: 'openai' }),
      },
    });
    const costTracking = new LlmCostTrackingService({ router, auditRepo });
    const orchestrator = new AgentOrchestratorService({
      registry: defaultAgentRegistry,
      costTracking,
      prompts: promptService,
      runRepo,
      checkpointer: new WorkspaceScopedCheckpointer(),
      audit: auditLogService,
    });

    const defaultQuotaConfig = {
      dailyQuotaLimit: 10000,
      reservedUploadQuota: 6000,
      circuitBreakerPercent: 85,
    };
    const ws = await workspaceRepo.createWorkspace({
      name: 'Agent Studio',
      slug: 'agent-studio',
      ownerId: 'user-editor',
      tier: SubscriptionTier.PRO,
      members: [
        { userId: 'user-editor', role: UserRole.EDITOR, joinedAt: new Date() },
        { userId: 'user-viewer', role: UserRole.VIEWER, joinedAt: new Date() },
      ],
      quotaConfig: defaultQuotaConfig,
    });
    workspaceId = String(ws._id);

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
    outsiderToken = signAccessToken({
      sub: 'user-outsider',
      email: 'outsider@studio.dev',
      role: UserRole.OWNER,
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

  it('lists registered agents, executes a workspace-prompt-backed LangGraph run, and persists both AgentRun + AIGenerationAudit', async () => {
    // Workspace overrides research prompt cleanly
    await promptService.createPrompt(workspaceId, {
      key: 'research.trends_competitors',
      name: 'Custom Studio Research',
      agentType: AgentType.RESEARCH,
      systemPrompt: 'Custom studio system prompt',
      userPromptTemplate: 'CUSTOM_OVERRIDE niche={{niche}}',
      temperature: 0.3,
      maxTokens: 1500,
      responseFormat: 'json',
      activateImmediately: true,
    });

    const agentsRes = await request(app)
      .get('/api/v1/ai/agents')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);
    expect(agentsRes.status).toBe(200);
    expect(agentsRes.body.data.agents).toHaveLength(Object.values(AgentType).length);

    // VIEWER cannot trigger agent execution -> 403
    const forbiddenRun = await request(app)
      .post('/api/v1/ai/runs')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        agentType: AgentType.RESEARCH,
        input: { niche: 'AI Agents' },
      });
    expect(forbiddenRun.status).toBe(403);

    // EDITOR triggers Research Agent via LangGraph
    const runRes = await request(app)
      .post('/api/v1/ai/runs')
      .set('Authorization', `Bearer ${editorToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        channelId: 'ch-1',
        videoId: 'vid-1',
        agentType: AgentType.RESEARCH,
        threadId: 'research-thread-1',
        input: { niche: 'YouTube Automation' },
      });

    expect(runRes.status).toBe(201);
    const run = runRes.body.data.run;
    expect(run.status).toBe('COMPLETED');
    expect(run.output.trendingAngles[0].title).toBe('LangGraph + BullMQ Workers');
    expect(run.tokenUsage.totalTokens).toBe(520);
    expect(run.costUsd).toBeGreaterThan(0);
    expect(run.stepTraces).toHaveLength(3);

    // Verify both AgentRun AND AIGenerationAudit were persisted (with custom prompt override)
    expect(auditRepo.audits).toHaveLength(1);
    expect(auditRepo.audits[0]?.agentType).toBe(AgentType.RESEARCH);
    expect(auditRepo.audits[0]?.promptSnapshot).toContain(
      'CUSTOM_OVERRIDE niche=YouTube Automation',
    );

    const listRes = await request(app)
      .get('/api/v1/ai/runs?agentType=RESEARCH')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data).toHaveLength(1);

    const getRes = await request(app)
      .get(`/api/v1/ai/runs/${String(run.id)}`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);
    expect(getRes.status).toBe(200);
    expect(getRes.body.data.run.id).toBe(run.id);
  });

  it('persists FAILED status cleanly when prompt variables are missing and isolates tenants', async () => {
    const failedRunRes = await request(app)
      .post('/api/v1/ai/runs')
      .set('Authorization', `Bearer ${editorToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        agentType: AgentType.SEO,
        // Missing required videoTitle, primaryKeyword, summary variables
        input: {},
      });

    expect(failedRunRes.status).toBe(201);
    expect(failedRunRes.body.data.run.status).toBe('FAILED');
    expect(failedRunRes.body.data.run.errorMessage).toContain('Missing required prompt variable');

    const outsiderRes = await request(app)
      .get('/api/v1/ai/runs')
      .set('Authorization', `Bearer ${outsiderToken}`)
      .set('x-workspace-id', workspaceId);
    expect(outsiderRes.status).toBe(403);
  });
});
