import { beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import {
  SubscriptionTier,
  UserRole,
  verifyWebhookSignature,
  N8N_WEBHOOK_HEADERS,
  type ListN8nExecutionsQueryInput,
  type ListN8nWorkflowsQueryInput,
  type ListWebhookDeliveriesQueryInput,
  type WebhookDeliveryDirection,
  type WebhookEventType,
} from '@yt-studio/shared';
import { AuditLogModel, type IAuditLogDocument } from '../models/audit-log.model.js';
import {
  N8nExecutionLogModel,
  type IN8nExecutionLogDocument,
} from '../models/n8n-execution-log.model.js';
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
  type CreateN8nWorkflowRecord,
  type IN8nWorkflowRepository,
  type UpdateN8nWorkflowPatch,
} from '../repositories/n8n-workflow.repository.js';
import {
  type CreateWebhookDeliveryRecord,
  type IWebhookDeliveryRepository,
  type UpdateWebhookDeliveryReplayPatch,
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
import { N8nWebhookService } from '../services/n8n-webhook.service.js';
import { signAccessToken } from '../utils/jwt.js';

class InMemoryWebhookDeliveryRepository implements IWebhookDeliveryRepository {
  public deliveries: IWebhookDeliveryDocument[] = [];

  public async findByEventId(
    workspaceId: string,
    direction: WebhookDeliveryDirection,
    eventId: string,
  ): Promise<IWebhookDeliveryDocument | null> {
    return (
      this.deliveries.find(
        (d) =>
          d.workspaceId === workspaceId &&
          d.direction === direction &&
          d.eventId === eventId &&
          !d.isDeleted,
      ) ?? null
    );
  }

  public async findByIdInWorkspace(
    workspaceId: string,
    deliveryId: string,
  ): Promise<IWebhookDeliveryDocument | null> {
    return (
      this.deliveries.find(
        (d) =>
          String(d._id) === deliveryId &&
          d.workspaceId === workspaceId &&
          !d.isDeleted,
      ) ?? null
    );
  }

  public async createDelivery(
    data: CreateWebhookDeliveryRecord,
  ): Promise<IWebhookDeliveryDocument> {
    const doc = new WebhookDeliveryModel({
      ...data,
      replayCount: data.replayCount ?? 0,
      isDeleted: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    this.deliveries.push(doc);
    return doc;
  }

  public async recordReplayResult(
    workspaceId: string,
    deliveryId: string,
    patch: UpdateWebhookDeliveryReplayPatch,
  ): Promise<IWebhookDeliveryDocument | null> {
    const doc = await this.findByIdInWorkspace(workspaceId, deliveryId);
    if (!doc) return null;
    doc.status = patch.status;
    if (patch.targetPath !== undefined) doc.targetPath = patch.targetPath;
    if (patch.httpStatus !== undefined) doc.httpStatus = patch.httpStatus;
    doc.attempts = (doc.attempts ?? 1) + (patch.attemptIncrement ?? 1);
    if (patch.latencyMs !== undefined) doc.latencyMs = patch.latencyMs;
    if (patch.signaturePrefix !== undefined) doc.signaturePrefix = patch.signaturePrefix;
    if (patch.responseSnippet !== undefined) doc.responseSnippet = patch.responseSnippet;
    doc.errorMessage = patch.errorMessage || undefined;
    if (patch.deliveredAt !== undefined) doc.deliveredAt = patch.deliveredAt;
    doc.lastReplayedAt = patch.lastReplayedAt;
    doc.replayCount = (doc.replayCount ?? 0) + 1;
    doc.updatedAt = new Date();
    return doc;
  }

  public async listByWorkspace(
    workspaceId: string,
    query: Partial<ListWebhookDeliveriesQueryInput> = {},
  ): Promise<PaginatedResult<IWebhookDeliveryDocument>> {
    const filtered = this.deliveries.filter((d) => {
      if (d.workspaceId !== workspaceId || d.isDeleted) return false;
      if (query.direction && d.direction !== query.direction) return false;
      if (query.status && d.status !== query.status) return false;
      if (query.eventType && d.eventType !== (query.eventType as WebhookEventType)) {
        return false;
      }
      return true;
    });
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.max(1, query.limit ?? 20);
    const data = filtered.slice((page - 1) * limit, page * limit);
    return {
      data,
      total: filtered.length,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(filtered.length / limit)),
    };
  }
}

class InMemoryExecutionLogRepository implements IN8nExecutionLogRepository {
  public logs: IN8nExecutionLogDocument[] = [];

  public async upsertExecutionLog(
    data: UpsertN8nExecutionLogRecord,
  ): Promise<IN8nExecutionLogDocument> {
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
    const doc = new N8nExecutionLogModel({
      ...data,
      retryCount: data.retryCount ?? 0,
      isDeleted: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    this.logs.push(doc);
    return doc;
  }

  public async findByIdInWorkspace(
    workspaceId: string,
    executionId: string,
  ): Promise<IN8nExecutionLogDocument | null> {
    return (
      this.logs.find(
        (l) =>
          String(l._id) === executionId &&
          l.workspaceId === workspaceId &&
          !l.isDeleted,
      ) ?? null
    );
  }

  public async listByWorkspace(
    workspaceId: string,
    query: Partial<ListN8nExecutionsQueryInput> = {},
  ): Promise<PaginatedResult<IN8nExecutionLogDocument>> {
    const filtered = this.logs.filter(
      (l) => l.workspaceId === workspaceId && !l.isDeleted,
    );
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.max(1, query.limit ?? 20);
    return {
      data: filtered.slice((page - 1) * limit, page * limit),
      total: filtered.length,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(filtered.length / limit)),
    };
  }

  public async getSummaryInWorkspace(): Promise<ExecutionSummaryMetrics> {
    return {
      total: this.logs.length,
      succeeded: this.logs.filter((l) => l.status === 'SUCCEEDED').length,
      failed: this.logs.filter((l) => l.status === 'FAILED').length,
      running: this.logs.filter((l) => l.status === 'RUNNING').length,
      averageDurationMs: 0,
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
  public async findByIdInWorkspace() {
    return null;
  }
  public async findByN8nIdInWorkspace() {
    return null;
  }
  public async countInWorkspace() {
    return 0;
  }
  public async listByWorkspace(
    _workspaceId: string,
    _query: Partial<ListN8nWorkflowsQueryInput> = {},
  ): Promise<PaginatedResult<IN8nWorkflowDocument>> {
    return { data: [], total: 0, page: 1, limit: 20, totalPages: 1 };
  }
  public async updateInWorkspace(
    _workspaceId: string,
    _workflowId: string,
    _patch: UpdateN8nWorkflowPatch,
  ) {
    return null;
  }
  public async softDeleteInWorkspace() {
    return null;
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

describe('Phase 72: n8n failure handling, backoff retries, and delivery/execution replay', () => {
  const webhookSecret = 'phase72-webhook-signing-secret-xyz';
  let app: express.Express;
  let deliveryRepo: InMemoryWebhookDeliveryRepository;
  let execRepo: InMemoryExecutionLogRepository;
  let auditLogRepo: InMemoryAuditLogRepository;
  let webhooks: N8nWebhookService;
  let workspaceId: string;
  let otherWorkspaceId: string;
  let ownerToken: string;
  let viewerToken: string;
  let foreignToken: string;
  let recordedDelays: number[];
  let webhookQueue: Array<{ status: number; body: string }>;
  let outboundRequests: Array<{
    url: string;
    headers: Record<string, string>;
    body: string;
  }>;
  let upstreamRetryCalls: Array<{ url: string; body: string }>;

  beforeEach(async () => {
    const workspaceRepo = new InMemoryWorkspaceRepository();
    deliveryRepo = new InMemoryWebhookDeliveryRepository();
    execRepo = new InMemoryExecutionLogRepository();
    auditLogRepo = new InMemoryAuditLogRepository();
    recordedDelays = [];
    webhookQueue = [];
    outboundRequests = [];
    upstreamRetryCalls = [];

    const ws = await workspaceRepo.createWorkspace({
      name: 'Replay Studio',
      slug: 'replay-studio',
      ownerId: 'owner-72',
      tier: SubscriptionTier.PRO,
      members: [
        { userId: 'owner-72', role: UserRole.OWNER, joinedAt: new Date() },
        { userId: 'viewer-72', role: UserRole.VIEWER, joinedAt: new Date() },
      ],
      quotaConfig: {
        dailyQuotaLimit: 10000,
        reservedUploadQuota: 1600,
        circuitBreakerPercent: 80,
      },
    });
    workspaceId = String(ws._id);

    const otherWs = await workspaceRepo.createWorkspace({
      name: 'Foreign Studio',
      slug: 'foreign-studio',
      ownerId: 'foreign-72',
      tier: SubscriptionTier.PRO,
      members: [{ userId: 'foreign-72', role: UserRole.OWNER, joinedAt: new Date() }],
      quotaConfig: {
        dailyQuotaLimit: 10000,
        reservedUploadQuota: 1600,
        circuitBreakerPercent: 80,
      },
    });
    otherWorkspaceId = String(otherWs._id);

    const client = new N8nClientService({
      apiBaseUrl: 'http://n8n.internal:5678',
      webhookUrl: 'http://n8n.internal:5678',
      apiKey: 'n8n_api_key_phase72_secret_value',
      webhookSecret,
      encryptionKey: 'phase72-encryption-key-0123456789abcdef',
      fetchImpl: async (input, init) => {
        const url = String(input);
        const body = typeof init?.body === 'string' ? init.body : '';
        const headers = (init?.headers ?? {}) as Record<string, string>;

        if (url.includes('/webhook/')) {
          outboundRequests.push({ url, headers, body });
          const next = webhookQueue.shift() ?? { status: 200, body: '{"ok":true}' };
          return new Response(next.body, { status: next.status });
        }

        if (url.endsWith('/api/v1/executions/exec-failed-72/retry')) {
          upstreamRetryCalls.push({ url, body });
          return new Response(
            JSON.stringify({
              data: {
                id: 'exec-retried-73',
                workflowId: 'n8n-wf-72',
                status: 'success',
                finished: true,
                mode: 'retry',
                startedAt: '2026-12-06T15:00:00.000Z',
                stoppedAt: '2026-12-06T15:00:00.450Z',
                data: {
                  resultData: {
                    runData: {
                      'Publish Summary Node': [
                        { executionTime: 410, executionStatus: 'success' },
                      ],
                    },
                  },
                },
              },
            }),
            { status: 200 },
          );
        }

        return new Response('{}', { status: 404 });
      },
    });

    const auditService = new AuditService(auditLogRepo);
    webhooks = new N8nWebhookService({
      client,
      deliveryRepo,
      workspaceRepo,
      audit: auditService,
      defaultMaxRetries: 2,
      baseRetryDelayMs: 5,
      sleepFn: async (ms) => {
        recordedDelays.push(ms);
      },
    });
    const executions = new N8nExecutionService({
      execRepo,
      workflowRepo: new InMemoryN8nWorkflowRepository(),
      client,
      audit: auditService,
    });

    const controller = new N8nController(
      client,
      auditService,
      webhooks,
      undefined,
      undefined,
      undefined,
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
      sub: 'owner-72',
      email: 'owner@ytstudio.local',
      role: UserRole.OWNER,
    });
    viewerToken = signAccessToken({
      sub: 'viewer-72',
      email: 'viewer@ytstudio.local',
      role: UserRole.VIEWER,
    });
    foreignToken = signAccessToken({
      sub: 'foreign-72',
      email: 'foreign@ytstudio.local',
      role: UserRole.OWNER,
    });
  });

  it('automatically retries transient 5xx outbound webhook failures with exponential backoff and skips retry on 400', async () => {
    webhookQueue.push(
      { status: 503, body: 'unavailable' },
      { status: 502, body: 'bad gateway' },
      { status: 200, body: '{"recovered":true}' },
    );

    const recovered = await webhooks.dispatchOutboundEvent(workspaceId, {
      eventType: 'video.published',
      webhookPath: 'webhook/transient-test',
      data: { videoId: 'vid-retry-1' },
    });

    expect(recovered.delivery['status']).toBe('DELIVERED');
    expect(recovered.delivery['attempts']).toBe(3);
    expect(recordedDelays).toEqual([5, 10]);
    expect(outboundRequests).toHaveLength(3);

    recordedDelays.length = 0;
    webhookQueue.push({ status: 400, body: 'bad contract' });

    const nonRetryable = await webhooks.dispatchOutboundEvent(workspaceId, {
      eventType: 'quota.warning',
      webhookPath: 'webhook/client-error',
      data: { remaining: 500 },
    });

    expect(nonRetryable.delivery['status']).toBe('FAILED');
    expect(nonRetryable.delivery['httpStatus']).toBe(400);
    expect(nonRetryable.delivery['attempts']).toBe(1);
    expect(recordedDelays).toEqual([]);
  });

  it('replays a failed outbound webhook delivery with a fresh signature, blocks duplicate replay with 409, and supports batch replay', async () => {
    webhookQueue.push({ status: 400, body: 'rejected' });
    const firstFail = await webhooks.dispatchOutboundEvent(workspaceId, {
      eventType: 'video.published',
      webhookPath: 'webhook/replay-single',
      data: { videoId: 'vid-72', title: 'Replayable Video' },
    });
    const firstId = String(firstFail.delivery['id']);

    webhookQueue.push({ status: 400, body: 'rejected-2' });
    await webhooks.dispatchOutboundEvent(workspaceId, {
      eventType: 'quota.warning',
      webhookPath: 'webhook/replay-batch',
      data: { ratio: 0.91 },
    });

    webhookQueue.push({ status: 200, body: '{"replayed":true}' });
    const replayRes = await request(app)
      .post(`/api/v1/n8n/webhooks/deliveries/${firstId}/replay`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({});

    expect(replayRes.status).toBe(200);
    expect(replayRes.body.data.delivery.status).toBe('DELIVERED');
    expect(replayRes.body.data.delivery.replayCount).toBe(1);
    expect(replayRes.body.data.delivery.eventId).toBe(firstFail.payload.eventId);

    const lastSent = outboundRequests[outboundRequests.length - 1]!;
    expect(
      verifyWebhookSignature({
        secret: webhookSecret,
        timestamp: lastSent.headers[N8N_WEBHOOK_HEADERS.TIMESTAMP],
        signature: lastSent.headers[N8N_WEBHOOK_HEADERS.SIGNATURE],
        body: lastSent.body,
      }),
    ).toEqual({ valid: true });
    expect(JSON.parse(lastSent.body).data).toEqual({
      videoId: 'vid-72',
      title: 'Replayable Video',
    });

    const dupReplay = await request(app)
      .post(`/api/v1/n8n/webhooks/deliveries/${firstId}/replay`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({});
    expect(dupReplay.status).toBe(409);

    const crossWorkspaceDenied = await request(app)
      .post(`/api/v1/n8n/webhooks/deliveries/${firstId}/replay`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', otherWorkspaceId)
      .send({});
    expect(crossWorkspaceDenied.status).toBe(403);

    const foreignReplay = await request(app)
      .post(`/api/v1/n8n/webhooks/deliveries/${firstId}/replay`)
      .set('Authorization', `Bearer ${foreignToken}`)
      .set('x-workspace-id', otherWorkspaceId)
      .send({});
    expect(foreignReplay.status).toBe(404);

    webhookQueue.push({ status: 200, body: '{"batch":true}' });
    const batchRes = await request(app)
      .post('/api/v1/n8n/webhooks/deliveries/replay-failed')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({ eventType: 'quota.warning' });

    expect(batchRes.status).toBe(200);
    expect(batchRes.body.data).toMatchObject({
      attempted: 1,
      succeeded: 1,
      failed: 0,
    });
  });

  it('retries a failed n8n execution log, links retriedFromExecutionId, enforces 409 on succeeded runs and 403 RBAC for viewers', async () => {
    const failedDoc = await execRepo.upsertExecutionLog({
      workspaceId,
      workflowId: 'wf-72',
      n8nWorkflowId: 'n8n-wf-72',
      workflowName: 'Daily Analytics Digest',
      n8nExecutionId: 'exec-failed-72',
      status: 'FAILED',
      mode: 'trigger',
      startedAt: new Date('2026-12-06T14:00:00.000Z'),
      nodeLogs: [],
      errorMessage: 'Upstream timeout',
      syncedAt: new Date(),
    });

    const okDoc = await execRepo.upsertExecutionLog({
      workspaceId,
      workflowId: 'wf-72',
      n8nWorkflowId: 'n8n-wf-72',
      workflowName: 'Daily Analytics Digest',
      n8nExecutionId: 'exec-ok-72',
      status: 'SUCCEEDED',
      mode: 'webhook',
      startedAt: new Date('2026-12-06T14:10:00.000Z'),
      nodeLogs: [],
      syncedAt: new Date(),
    });

    const viewerDenied = await request(app)
      .post(`/api/v1/n8n/executions/${String(failedDoc._id)}/retry`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({});
    expect(viewerDenied.status).toBe(403);

    const retryOk = await request(app)
      .post(`/api/v1/n8n/executions/${String(failedDoc._id)}/retry`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({ loadWorkflow: true });

    expect(retryOk.status).toBe(200);
    expect(upstreamRetryCalls).toHaveLength(1);
    expect(JSON.parse(upstreamRetryCalls[0]!.body)).toEqual({ loadWorkflow: true });
    expect(retryOk.body.data.execution).toMatchObject({
      n8nExecutionId: 'exec-retried-73',
      retriedFromExecutionId: String(failedDoc._id),
      retryCount: 1,
      status: 'SUCCEEDED',
      mode: 'retry',
    });

    const conflictRes = await request(app)
      .post(`/api/v1/n8n/executions/${String(okDoc._id)}/retry`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({});
    expect(conflictRes.status).toBe(409);

    expect(
      auditLogRepo.entries.some(
        (entry) => entry.metadata?.['event'] === 'N8N_EXECUTION_RETRIED',
      ),
    ).toBe(true);
  });
});
