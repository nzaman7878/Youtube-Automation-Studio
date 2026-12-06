import { beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import {
  SubscriptionTier,
  UserRole,
  type ListN8nExecutionsQueryInput,
  type ListN8nTriggerSubscriptionsQueryInput,
  type ListN8nWorkflowsQueryInput,
  type ListWebhookDeliveriesQueryInput,
  type UpdateN8nTriggerSubscriptionInput,
  type WebhookDeliveryDirection,
  type WebhookEventType,
} from '@yt-studio/shared';
import { AuditLogModel, type IAuditLogDocument } from '../models/audit-log.model.js';
import {
  N8nExecutionLogModel,
  type IN8nExecutionLogDocument,
} from '../models/n8n-execution-log.model.js';
import {
  N8nTriggerSubscriptionModel,
  type IN8nTriggerSubscriptionDocument,
} from '../models/n8n-trigger-subscription.model.js';
import {
  N8nWorkflowModel,
  type IN8nWorkflowDocument,
} from '../models/n8n-workflow.model.js';
import {
  WebhookDeliveryModel,
  type IWebhookDeliveryDocument,
} from '../models/webhook-delivery.model.js';
import { WorkspaceModel, type IWorkspaceDocument } from '../models/workspace.model.js';
import {
  type AuditLogPage,
  type CreateAuditLogRecord,
  type IAuditLogRepository,
} from '../repositories/audit-log.repository.js';
import { type PaginatedResult } from '../repositories/base.repository.js';
import {
  type ExecutionSummaryMetrics,
  type IN8nExecutionLogRepository,
  type UpsertN8nExecutionLogRecord,
} from '../repositories/n8n-execution-log.repository.js';
import {
  type CreateN8nTriggerSubscriptionRecord,
  type IN8nTriggerSubscriptionRepository,
} from '../repositories/n8n-trigger-subscription.repository.js';
import {
  type CreateN8nWorkflowRecord,
  type IN8nWorkflowRepository,
  type UpdateN8nWorkflowPatch,
} from '../repositories/n8n-workflow.repository.js';
import {
  type CreateWebhookDeliveryRecord,
  type IWebhookDeliveryRepository,
} from '../repositories/webhook-delivery.repository.js';
import {
  type CreateWorkspaceRecord,
  type IWorkspaceRepository,
} from '../repositories/workspace.repository.js';
import { N8nController } from '../controllers/n8n.controller.js';
import { errorMiddleware } from '../middlewares/error.middleware.js';
import { requestIdMiddleware } from '../middlewares/request-id.middleware.js';
import { createRequireWorkspaceMember } from '../middlewares/workspace.middleware.js';
import { createN8nRouter } from '../routes/n8n.routes.js';
import { AuditService } from '../services/audit.service.js';
import { N8nClientService } from '../services/n8n-client.service.js';
import { N8nExecutionService } from '../services/n8n-execution.service.js';
import { N8nTemplateService } from '../services/n8n-template.service.js';
import { N8nTriggerDispatcherService } from '../services/n8n-trigger-dispatcher.service.js';
import { N8nWebhookService } from '../services/n8n-webhook.service.js';
import { N8nWorkflowService } from '../services/n8n-workflow.service.js';
import { signAccessToken } from '../utils/jwt.js';

class InMemoryExecutionLogRepository implements IN8nExecutionLogRepository {
  public logs: IN8nExecutionLogDocument[] = [];
  public async upsertExecutionLog(data: UpsertN8nExecutionLogRecord) {
    const existing = this.logs.find(
      (l) =>
        l.workspaceId === data.workspaceId &&
        l.n8nExecutionId === data.n8nExecutionId &&
        !l.isDeleted,
    );
    if (existing) {
      Object.assign(existing, data, { updatedAt: new Date() });
      return existing;
    }
    const created = new N8nExecutionLogModel({
      ...data,
      isDeleted: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    this.logs.push(created);
    return created;
  }
  public async findByIdInWorkspace(workspaceId: string, executionId: string) {
    return (
      this.logs.find(
        (l) => String(l._id) === executionId && l.workspaceId === workspaceId && !l.isDeleted,
      ) ?? null
    );
  }
  public async listByWorkspace(
    workspaceId: string,
    query: Partial<ListN8nExecutionsQueryInput> = {},
  ): Promise<PaginatedResult<IN8nExecutionLogDocument>> {
    const filtered = this.logs.filter((l) => {
      if (l.workspaceId !== workspaceId || l.isDeleted) return false;
      if (query.workflowId && l.workflowId !== query.workflowId) return false;
      if (query.status && l.status !== query.status) return false;
      if (query.search) {
        const s = query.search.toLowerCase();
        const hay = `${l.workflowName} ${l.errorMessage ?? ''} ${l.n8nExecutionId}`.toLowerCase();
        if (!hay.includes(s)) return false;
      }
      return true;
    });
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    return {
      data: filtered.slice((page - 1) * limit, page * limit),
      total: filtered.length,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(filtered.length / limit)),
    };
  }
  public async getSummaryInWorkspace(
    workspaceId: string,
    workflowId?: string,
  ): Promise<ExecutionSummaryMetrics> {
    const matching = this.logs.filter(
      (l) =>
        l.workspaceId === workspaceId &&
        !l.isDeleted &&
        (!workflowId || l.workflowId === workflowId),
    );
    const durations = matching
      .map((l) => l.durationMs)
      .filter((v): v is number => typeof v === 'number');
    return {
      total: matching.length,
      succeeded: matching.filter((l) => l.status === 'SUCCEEDED').length,
      failed: matching.filter((l) => l.status === 'FAILED').length,
      running: matching.filter((l) => l.status === 'RUNNING' || l.status === 'WAITING').length,
      averageDurationMs:
        durations.length > 0
          ? Math.round(durations.reduce((s, v) => s + v, 0) / durations.length)
          : 0,
    };
  }
}

class InMemoryN8nWorkflowRepository implements IN8nWorkflowRepository {
  public workflows: IN8nWorkflowDocument[] = [];
  public async createWorkflow(data: CreateN8nWorkflowRecord) {
    const doc = new N8nWorkflowModel({ ...data, isDeleted: false });
    this.workflows.push(doc);
    return doc;
  }
  public async findByIdInWorkspace(workspaceId: string, workflowId: string) {
    return (
      this.workflows.find(
        (w) => String(w._id) === workflowId && w.workspaceId === workspaceId && !w.isDeleted,
      ) ?? null
    );
  }
  public async findByN8nIdInWorkspace(workspaceId: string, n8nWorkflowId: string) {
    return (
      this.workflows.find(
        (w) =>
          w.workspaceId === workspaceId &&
          w.n8nWorkflowId === n8nWorkflowId &&
          !w.isDeleted,
      ) ?? null
    );
  }
  public async countInWorkspace(workspaceId: string) {
    return this.workflows.filter((w) => w.workspaceId === workspaceId && !w.isDeleted).length;
  }
  public async listByWorkspace(
    workspaceId: string,
    _query: Partial<ListN8nWorkflowsQueryInput> = {},
  ): Promise<PaginatedResult<IN8nWorkflowDocument>> {
    const data = this.workflows.filter((w) => w.workspaceId === workspaceId && !w.isDeleted);
    return { data, total: data.length, page: 1, limit: 20, totalPages: 1 };
  }
  public async updateInWorkspace(
    _w: string,
    _id: string,
    _p: UpdateN8nWorkflowPatch,
  ) {
    return null;
  }
  public async softDeleteInWorkspace() {
    return null;
  }
}

class InMemoryTriggerSubRepository implements IN8nTriggerSubscriptionRepository {
  public async createSubscription(data: CreateN8nTriggerSubscriptionRecord) {
    return new N8nTriggerSubscriptionModel({ ...data, triggerCount: 0, isDeleted: false });
  }
  public async findByIdInWorkspace() {
    return null;
  }
  public async findByNameInWorkspace() {
    return null;
  }
  public async listByWorkspace(
    _w: string,
    _q?: Partial<ListN8nTriggerSubscriptionsQueryInput>,
  ): Promise<PaginatedResult<IN8nTriggerSubscriptionDocument>> {
    return { data: [], total: 0, page: 1, limit: 20, totalPages: 1 };
  }
  public async updateInWorkspace(
    _w: string,
    _id: string,
    _p: UpdateN8nTriggerSubscriptionInput,
  ) {
    return null;
  }
  public async softDeleteInWorkspace() {
    return null;
  }
  public async findMatchingActive(_w: string, _e: WebhookEventType, _c?: string) {
    return [];
  }
  public async recordTriggered() {
    return;
  }
}

class InMemoryWebhookDeliveryRepository implements IWebhookDeliveryRepository {
  public async createDelivery(data: CreateWebhookDeliveryRecord) {
    return new WebhookDeliveryModel({ ...data, isDeleted: false });
  }
  public async findByEventId(_w: string, _d: WebhookDeliveryDirection, _e: string) {
    return null;
  }
  public async listByWorkspace(
    _w: string,
    _q?: Partial<ListWebhookDeliveriesQueryInput>,
  ): Promise<PaginatedResult<IWebhookDeliveryDocument>> {
    return { data: [], total: 0, page: 1, limit: 20, totalPages: 1 };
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

describe('Phase 70: n8n execution run history and scrubbed node logs API', () => {
  let app: express.Express;
  let workflowRepo: InMemoryN8nWorkflowRepository;
  let execRepo: InMemoryExecutionLogRepository;
  let auditLogRepo: InMemoryAuditLogRepository;
  let workspaceId: string;
  let otherWorkspaceId: string;
  let ownedWorkflowId: string;
  let ownerToken: string;
  let viewerToken: string;

  beforeEach(async () => {
    const workspaceRepo = new InMemoryWorkspaceRepository();
    workflowRepo = new InMemoryN8nWorkflowRepository();
    execRepo = new InMemoryExecutionLogRepository();
    auditLogRepo = new InMemoryAuditLogRepository();

    const ws = await workspaceRepo.createWorkspace({
      name: 'Exec Logs Studio',
      slug: 'exec-logs-studio',
      ownerId: 'owner-70',
      tier: SubscriptionTier.PRO,
      members: [
        { userId: 'owner-70', role: UserRole.OWNER, joinedAt: new Date() },
        { userId: 'viewer-70', role: UserRole.VIEWER, joinedAt: new Date() },
      ],
      quotaConfig: {
        dailyQuotaLimit: 10000,
        reservedUploadQuota: 1600,
        circuitBreakerPercent: 80,
      },
    });
    workspaceId = String(ws._id);

    const wsOther = await workspaceRepo.createWorkspace({
      name: 'Foreign Studio',
      slug: 'foreign-studio',
      ownerId: 'owner-70',
      tier: SubscriptionTier.PRO,
      members: [{ userId: 'owner-70', role: UserRole.OWNER, joinedAt: new Date() }],
      quotaConfig: {
        dailyQuotaLimit: 10000,
        reservedUploadQuota: 1600,
        circuitBreakerPercent: 80,
      },
    });
    otherWorkspaceId = String(wsOther._id);

    const wfOwned = await workflowRepo.createWorkflow({
      workspaceId,
      n8nWorkflowId: 'n8n-wf-owned-70',
      name: 'Auto-Tweet New Video with AI Summary',
      triggerEvents: ['video.published'],
      active: true,
      nodeCount: 2,
      nodesSummary: [],
      blueprintSnapshot: {
        name: 'Auto-Tweet New Video with AI Summary',
        active: true,
        nodes: [],
        connections: {},
        settings: {},
      },
      syncStatus: 'SYNCED',
    });
    ownedWorkflowId = String(wfOwned._id);

    const client = new N8nClientService({
      apiBaseUrl: 'http://n8n.internal:5678',
      webhookUrl: 'http://n8n.internal:5678',
      apiKey: 'phase70_n8n_api_key_with_32_chars',
      fetchImpl: async (input) => {
        const url = new URL(String(input));
        if (url.pathname === '/api/v1/executions') {
          return new Response(
            JSON.stringify({
              data: [
                {
                  id: 'exec-7001',
                  workflowId: 'n8n-wf-owned-70',
                  status: 'success',
                  finished: true,
                  mode: 'webhook',
                  startedAt: '2026-12-06T10:00:00.000Z',
                  stoppedAt: '2026-12-06T10:00:01.200Z',
                  data: {
                    resultData: {
                      runData: {
                        'YT Video Published Webhook': [
                          {
                            executionTime: 18,
                            executionStatus: 'success',
                            data: { main: [[{ json: { ok: true } }]] },
                          },
                        ],
                      },
                    },
                  },
                },
                {
                  id: 'exec-7002',
                  workflowId: 'n8n-wf-owned-70',
                  status: 'error',
                  finished: true,
                  mode: 'trigger',
                  startedAt: '2026-12-06T10:05:00.000Z',
                  stoppedAt: '2026-12-06T10:05:00.600Z',
                  data: {
                    resultData: {
                      error: {
                        message:
                          'Auth failed with Bearer verylongsecretjwt.token.value123456 and sk-proj-abc123def456ghi789',
                      },
                      runData: {
                        'Publish Announcement to X': [
                          {
                            executionTime: 550,
                            executionStatus: 'error',
                            error: {
                              message:
                                'HTTP 401 sk-proj-abc123def456ghi789 rejected by upstream',
                            },
                          },
                        ],
                      },
                    },
                  },
                },
                {
                  id: 'exec-foreign-9999',
                  workflowId: 'n8n-wf-foreign-tenant',
                  status: 'success',
                  finished: true,
                  mode: 'webhook',
                  startedAt: '2026-12-06T10:10:00.000Z',
                  stoppedAt: '2026-12-06T10:10:00.200Z',
                },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response('{}', { status: 404 });
      },
    });

    const auditService = new AuditService(auditLogRepo);
    const webhooks = new N8nWebhookService({
      client,
      deliveryRepo: new InMemoryWebhookDeliveryRepository(),
      workspaceRepo,
      audit: auditService,
    });
    const triggers = new N8nTriggerDispatcherService({
      subRepo: new InMemoryTriggerSubRepository(),
      webhooks,
      audit: auditService,
    });
    const templates = new N8nTemplateService({ audit: auditService });
    const workflows = new N8nWorkflowService({
      workflowRepo,
      workspaceRepo,
      client,
      templates,
      triggers,
      audit: auditService,
    });
    const executions = new N8nExecutionService({
      execRepo,
      workflowRepo,
      client,
      audit: auditService,
    });

    const controller = new N8nController(
      client,
      auditService,
      webhooks,
      triggers,
      templates,
      workflows,
      executions,
    );

    const appInstance = express();
    appInstance.use(express.json());
    appInstance.use(requestIdMiddleware);
    appInstance.use(
      '/api/v1/n8n',
      createN8nRouter(controller, createRequireWorkspaceMember(workspaceRepo)),
    );
    appInstance.use(errorMiddleware);
    app = appInstance;

    ownerToken = signAccessToken({
      sub: 'owner-70',
      email: 'owner@ytstudio.local',
      role: UserRole.OWNER,
    });
    viewerToken = signAccessToken({
      sub: 'viewer-70',
      email: 'viewer@ytstudio.local',
      role: UserRole.VIEWER,
    });
  });

  it('syncs tenant-scoped executions, extracts node step logs, and scrubs secret tokens', async () => {
    const syncRes = await request(app)
      .post('/api/v1/n8n/executions/sync')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({ limit: 25, includeNodeData: true });

    expect(syncRes.status).toBe(200);
    // Foreign execution must be excluded strictly
    expect(syncRes.body.data.syncedCount).toBe(2);
    expect(execRepo.logs.some((l) => l.n8nExecutionId === 'exec-foreign-9999')).toBe(
      false,
    );

    const failedLog = execRepo.logs.find((l) => l.n8nExecutionId === 'exec-7002')!;
    expect(failedLog.status).toBe('FAILED');
    expect(failedLog.durationMs).toBe(600);
    expect(failedLog.errorMessage).toContain('[REDACTED_SECRET]');
    expect(failedLog.errorMessage).not.toContain('sk-proj-abc123def456ghi789');
    expect(failedLog.errorMessage).not.toContain('verylongsecretjwt');
    expect(failedLog.nodeLogs[0]?.errorMessage).toContain('[REDACTED_SECRET]');

    expect(
      auditLogRepo.entries.some((e) => e.metadata?.['event'] === 'N8N_EXECUTIONS_SYNCED'),
    ).toBe(true);
  });

  it('queries paginated execution history, per-workflow executions, detail view, and RBAC', async () => {
    const viewerSyncDenied = await request(app)
      .post('/api/v1/n8n/executions/sync')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({});
    expect(viewerSyncDenied.status).toBe(403);

    await request(app)
      .post('/api/v1/n8n/executions/sync')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({});

    const listRes = await request(app)
      .get('/api/v1/n8n/executions?status=FAILED')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data).toHaveLength(1);
    expect(listRes.body.meta.summary.total).toBe(2);
    expect(listRes.body.meta.summary.succeeded).toBe(1);
    expect(listRes.body.meta.summary.failed).toBe(1);

    const wfExecs = await request(app)
      .get(`/api/v1/n8n/workflows/${ownedWorkflowId}/executions`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);
    expect(wfExecs.status).toBe(200);
    expect(wfExecs.body.data).toHaveLength(2);

    const execId = listRes.body.data[0].id as string;
    const detail = await request(app)
      .get(`/api/v1/n8n/executions/${execId}`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);
    expect(detail.status).toBe(200);
    expect(detail.body.data.execution.nodeLogs).toHaveLength(1);

    const crossTenant = await request(app)
      .get(`/api/v1/n8n/executions/${execId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', otherWorkspaceId);
    expect(crossTenant.status).toBe(404);
  });
});
