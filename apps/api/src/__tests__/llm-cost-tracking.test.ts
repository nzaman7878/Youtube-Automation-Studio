import { beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import {
  AgentType,
  SubscriptionTier,
  UserRole,
  VideoPipelineStatus,
  type AiUsageSummaryQueryInput,
  type ListAiAuditsQueryInput,
} from '@yt-studio/shared';
import {
  DeterministicMockLlmProvider,
  LlmClientRouter,
  LlmProviderError,
} from '@yt-studio/agents';
import {
  AiGenerationAuditModel,
  type IAiGenerationAuditDocument,
} from '../models/ai-generation-audit.model.js';
import {
  computeAiUsageSummaryFromDocs,
  type CreateAiGenerationAuditRecord,
  type IAiGenerationAuditRepository,
} from '../repositories/ai-generation-audit.repository.js';
import { type PaginatedResult } from '../repositories/base.repository.js';
import { WorkspaceModel, type IWorkspaceDocument } from '../models/workspace.model.js';
import {
  type CreateWorkspaceRecord,
  type IWorkspaceRepository,
} from '../repositories/workspace.repository.js';
import { AiController } from '../controllers/ai.controller.js';
import { errorMiddleware } from '../middlewares/error.middleware.js';
import { requestIdMiddleware } from '../middlewares/request-id.middleware.js';
import { createRequireWorkspaceMember } from '../middlewares/workspace.middleware.js';
import { createAiRouter } from '../routes/ai.routes.js';
import { LlmCostTrackingService } from '../services/llm-cost-tracking.service.js';
import { signAccessToken } from '../utils/jwt.js';

class InMemoryAiGenerationAuditRepository implements IAiGenerationAuditRepository {
  public audits: IAiGenerationAuditDocument[] = [];

  public async createAudit(
    data: CreateAiGenerationAuditRecord,
  ): Promise<IAiGenerationAuditDocument> {
    const now = new Date();
    const doc = new AiGenerationAuditModel({
      ...data,
      isDeleted: false,
      createdAt: now,
      updatedAt: now,
    });
    this.audits.push(doc);
    return doc;
  }

  public async findByIdInWorkspace(workspaceId: string, auditId: string) {
    return (
      this.audits.find(
        (a) => String(a._id) === auditId && a.workspaceId === workspaceId && !a.isDeleted,
      ) ?? null
    );
  }

  public async listByWorkspace(
    workspaceId: string,
    query: Partial<ListAiAuditsQueryInput> = {},
  ): Promise<PaginatedResult<IAiGenerationAuditDocument>> {
    const filtered = this.audits.filter((a) => {
      if (a.workspaceId !== workspaceId || a.isDeleted) return false;
      if (query.agentType && a.agentType !== query.agentType) return false;
      if (query.provider && a.provider !== query.provider) return false;
      if (query.channelId && a.channelId !== query.channelId) return false;
      if (query.videoId && a.videoId !== query.videoId) return false;
      if (query.status && a.status !== query.status) return false;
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

  public async summarizeUsageInWorkspace(
    workspaceId: string,
    query: Partial<AiUsageSummaryQueryInput> = {},
  ) {
    return computeAiUsageSummaryFromDocs(this.audits, workspaceId, query);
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

describe('Phase 49: LLM cost tracking & /api/v1/ai observability', () => {
  let app: express.Express;
  let auditRepo: InMemoryAiGenerationAuditRepository;
  let workspaceRepo: InMemoryWorkspaceRepository;
  let service: LlmCostTrackingService;
  let workspaceId: string;
  let otherWorkspaceId: string;
  let viewerToken: string;
  let outsiderToken: string;

  beforeEach(async () => {
    auditRepo = new InMemoryAiGenerationAuditRepository();
    workspaceRepo = new InMemoryWorkspaceRepository();

    let latencyTick = 1000;
    const router = new LlmClientRouter({
      defaultProvider: 'gemini',
      fallbackOrder: ['gemini', 'openai'],
      maxRetriesPerProvider: 0,
      retryDelayMs: 0,
      nowProvider: () => {
        latencyTick += 125;
        return latencyTick;
      },
      adapters: {
        gemini: new DeterministicMockLlmProvider({
          provider: 'gemini',
          responder: async () => ({
            content: '{"hook":"Stop wasting quota"}',
            tokenUsage: {
              promptTokens: 1000,
              completionTokens: 500,
              totalTokens: 1500,
            },
          }),
        }),
        openai: new DeterministicMockLlmProvider({
          provider: 'openai',
          responder: async (req) => {
            if (req.metadata?.forceFail) {
              throw new LlmProviderError({
                provider: 'openai',
                statusCode: 400,
                code: 'BAD_PROMPT',
                message: 'Prompt violated format',
                retryable: false,
              });
            }
            return {
              content: 'Final YouTube script draft',
              tokenUsage: {
                promptTokens: 2000,
                completionTokens: 1000,
                totalTokens: 3000,
              },
            };
          },
        }),
      },
    });

    service = new LlmCostTrackingService({ router, auditRepo });

    const defaultQuotaConfig = {
      dailyQuotaLimit: 10000,
      reservedUploadQuota: 6000,
      circuitBreakerPercent: 85,
    };

    const ws1 = await workspaceRepo.createWorkspace({
      name: 'AI Studio',
      slug: 'ai-studio',
      ownerId: 'user-owner',
      tier: SubscriptionTier.PRO,
      members: [{ userId: 'user-viewer', role: UserRole.VIEWER, joinedAt: new Date() }],
      quotaConfig: defaultQuotaConfig,
    });
    workspaceId = String(ws1._id);

    const ws2 = await workspaceRepo.createWorkspace({
      name: 'Other Studio',
      slug: 'other-studio',
      ownerId: 'user-outsider',
      tier: SubscriptionTier.STARTER,
      members: [{ userId: 'user-outsider', role: UserRole.OWNER, joinedAt: new Date() }],
      quotaConfig: defaultQuotaConfig,
    });
    otherWorkspaceId = String(ws2._id);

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
        new AiController(service),
        createRequireWorkspaceMember(workspaceRepo),
      ),
    );
    app.use(errorMiddleware);
  });

  it('tracks LLM calls into AIGenerationAudit and aggregates workspace usage across providers and agent types', async () => {
    const res1 = await service.generateTracked(
      {
        messages: [{ role: 'user', content: 'Generate hook JSON' }],
        responseFormat: 'json',
      },
      {
        workspaceId,
        channelId: 'ch-1',
        videoId: 'vid-1',
        agentType: AgentType.SCRIPT,
        stage: VideoPipelineStatus.SCRIPTING,
      },
    );
    expect(res1.structured).toEqual({ hook: 'Stop wasting quota' });

    const res2 = await service.generateTracked(
      {
        messages: [{ role: 'user', content: 'Polish script' }],
      },
      {
        workspaceId,
        channelId: 'ch-1',
        agentType: AgentType.SEO,
        preferredProvider: 'openai',
      },
    );
    expect(res2.provider).toBe('openai');
    expect(res2.costUsd).toBe(0.015);

    // Other workspace usage remains isolated
    await service.generateTracked(
      { messages: [{ role: 'user', content: 'Isolated call' }] },
      { workspaceId: otherWorkspaceId, agentType: AgentType.RESEARCH },
    );

    const usageRes = await request(app)
      .get('/api/v1/ai/usage')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);

    expect(usageRes.status).toBe(200);
    const usage = usageRes.body.data.usage;
    expect(usage.totalCalls).toBe(2);
    expect(usage.succeededCalls).toBe(2);
    expect(usage.totalPromptTokens).toBe(3000);
    expect(usage.totalCompletionTokens).toBe(1500);
    expect(usage.totalTokens).toBe(4500);
    expect(usage.totalCostUsd).toBeGreaterThan(0.015);
    expect(usage.byProvider.gemini.calls).toBe(1);
    expect(usage.byProvider.openai.calls).toBe(1);
    expect(usage.byAgentType[AgentType.SCRIPT]?.calls).toBe(1);
    expect(usage.byAgentType[AgentType.SEO]?.calls).toBe(1);
  });

  it('lists provider catalog, paginates AI audit records, protects tenant boundaries, and logs failures', async () => {
    await service.generateTracked(
      { messages: [{ role: 'user', content: 'Research niche' }] },
      { workspaceId, channelId: 'ch-1', agentType: AgentType.RESEARCH },
    );

    // Force failure on openai with fallback to gemini -> records failed openai attempt + gemini success
    await expect(
      service.generateTracked(
        {
          messages: [{ role: 'user', content: 'Bad prompt' }],
          metadata: { forceFail: true },
        },
        {
          workspaceId,
          agentType: AgentType.MODERATION,
          preferredProvider: 'openai',
        },
      ),
    ).resolves.toMatchObject({ provider: 'gemini' });

    const providersRes = await request(app)
      .get('/api/v1/ai/providers')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);
    expect(providersRes.status).toBe(200);
    expect(providersRes.body.data.providers.some((p: { provider: string; configured: boolean }) => p.provider === 'gemini' && p.configured)).toBe(true);
    expect(providersRes.body.data.pricing.length).toBeGreaterThanOrEqual(5);

    const auditsRes = await request(app)
      .get('/api/v1/ai/audits?status=FAILED')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);
    expect(auditsRes.status).toBe(200);
    expect(auditsRes.body.data).toHaveLength(1);
    expect(auditsRes.body.data[0].provider).toBe('openai');
    expect(auditsRes.body.data[0].errorMessage).toBe('Prompt violated format');

    const auditId = String(auditsRes.body.data[0].id);
    const detailRes = await request(app)
      .get(`/api/v1/ai/audits/${auditId}`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.data.audit.id).toBe(auditId);

    const outsiderRes = await request(app)
      .get('/api/v1/ai/usage')
      .set('Authorization', `Bearer ${outsiderToken}`)
      .set('x-workspace-id', workspaceId);
    expect(outsiderRes.status).toBe(403);
  });
});
