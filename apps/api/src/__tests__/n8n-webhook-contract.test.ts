import crypto from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import {
  N8N_WEBHOOK_HEADERS,
  SubscriptionTier,
  UserRole,
  signWebhookPayload,
  verifyWebhookSignature,
  type ListWebhookDeliveriesQueryInput,
  type WebhookDeliveryDirection,
} from '@yt-studio/shared';
import { AuditLogModel, type IAuditLogDocument } from '../models/audit-log.model.js';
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
import { N8nWebhookService } from '../services/n8n-webhook.service.js';
import { signAccessToken } from '../utils/jwt.js';

class InMemoryWebhookDeliveryRepository implements IWebhookDeliveryRepository {
  public deliveries: IWebhookDeliveryDocument[] = [];
  public async createDelivery(data: CreateWebhookDeliveryRecord) {
    const doc = new WebhookDeliveryModel({
      ...data,
      attempts: data.attempts ?? 1,
      isDeleted: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    this.deliveries.push(doc);
    return doc;
  }
  public async findByEventId(
    workspaceId: string,
    direction: WebhookDeliveryDirection,
    eventId: string,
  ) {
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
  public async listByWorkspace(
    workspaceId: string,
    query: Partial<ListWebhookDeliveriesQueryInput> = {},
  ): Promise<PaginatedResult<IWebhookDeliveryDocument>> {
    const filtered = this.deliveries.filter((d) => {
      if (d.workspaceId !== workspaceId || d.isDeleted) return false;
      if (query.direction && d.direction !== query.direction) return false;
      if (query.status && d.status !== query.status) return false;
      if (query.eventType && d.eventType !== query.eventType) return false;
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

describe('Phase 66: Backend <-> n8n bi-directional webhook contract', () => {
  const webhookSecret = 'phase66_n8n_webhook_hmac_secret_min_32ch';
  let app: express.Express;
  let deliveryRepo: InMemoryWebhookDeliveryRepository;
  let auditLogRepo: InMemoryAuditLogRepository;
  let workspaceId: string;
  let ownerToken: string;
  let viewerToken: string;
  let outboundCalls: Array<{ url: string; headers: Record<string, string>; body: string }>;
  let mockOutboundStatus: number;

  beforeEach(async () => {
    const workspaceRepo = new InMemoryWorkspaceRepository();
    deliveryRepo = new InMemoryWebhookDeliveryRepository();
    auditLogRepo = new InMemoryAuditLogRepository();
    outboundCalls = [];
    mockOutboundStatus = 200;

    const ws = await workspaceRepo.createWorkspace({
      name: 'Webhook Contract Workspace',
      slug: 'webhook-contract-ws',
      ownerId: 'owner-66',
      tier: SubscriptionTier.PRO,
      members: [
        { userId: 'owner-66', role: UserRole.OWNER, joinedAt: new Date() },
        { userId: 'viewer-66', role: UserRole.VIEWER, joinedAt: new Date() },
      ],
      quotaConfig: {
        dailyQuotaLimit: 10000,
        reservedUploadQuota: 1600,
        circuitBreakerPercent: 80,
      },
    });
    workspaceId = String(ws._id);

    const client = new N8nClientService({
      apiBaseUrl: 'http://n8n.internal:5678',
      webhookUrl: 'http://n8n.internal:5678',
      apiKey: 'phase66_valid_n8n_api_key_32chars',
      webhookSecret,
      fetchImpl: async (input, init) => {
        outboundCalls.push({
          url: String(input),
          headers: (init?.headers ?? {}) as Record<string, string>,
          body: String(init?.body ?? ''),
        });
        return new Response(
          mockOutboundStatus === 200 ? '{"received":true}' : '{"error":"bad gateway"}',
          { status: mockOutboundStatus },
        );
      },
    });

    const auditService = new AuditService(auditLogRepo);
    const webhookService = new N8nWebhookService({
      client,
      deliveryRepo,
      workspaceRepo,
      audit: auditService,
    });
    const controller = new N8nController(client, auditService, webhookService);

    const appInstance = express();
    appInstance.use(
      express.json({
        verify: (req, _res, buf) => {
          (req as express.Request & { rawBody?: string }).rawBody = buf.toString('utf8');
        },
      }),
    );
    appInstance.use(requestIdMiddleware);
    appInstance.use(
      '/api/v1/n8n',
      createN8nRouter(controller, createRequireWorkspaceMember(workspaceRepo)),
    );
    appInstance.use(errorMiddleware);
    app = appInstance;

    ownerToken = signAccessToken({
      sub: 'owner-66',
      email: 'owner@ytstudio.local',
      role: UserRole.OWNER,
    });
    viewerToken = signAccessToken({
      sub: 'viewer-66',
      email: 'viewer@ytstudio.local',
      role: UserRole.VIEWER,
    });
  });

  it('dispatches HMAC-signed outbound events to n8n and records DELIVERED & FAILED delivery logs', async () => {
    const okRes = await request(app)
      .post('/api/v1/n8n/webhooks/dispatch')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        eventType: 'video.published',
        webhookPath: 'webhook/yt-publish-hooks',
        data: { videoId: 'vid-66', youtubeVideoId: 'dQw4w9WgXcQ' },
      });

    expect(okRes.status).toBe(200);
    expect(okRes.body.data.delivery.status).toBe('DELIVERED');
    expect(outboundCalls).toHaveLength(1);
    expect(outboundCalls[0]?.url).toBe('http://n8n.internal:5678/webhook/yt-publish-hooks');

    const sentHeaders = outboundCalls[0]!.headers;
    const verifiedByN8n = verifyWebhookSignature({
      secret: webhookSecret,
      timestamp: sentHeaders[N8N_WEBHOOK_HEADERS.TIMESTAMP],
      signature: sentHeaders[N8N_WEBHOOK_HEADERS.SIGNATURE],
      body: outboundCalls[0]!.body,
    });
    expect(verifiedByN8n).toEqual({ valid: true });

    mockOutboundStatus = 502;
    const failRes = await request(app)
      .post('/api/v1/n8n/webhooks/dispatch')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        eventType: 'quota.warning',
        data: { remainingUnits: 1200 },
      });
    expect(failRes.status).toBe(202);
    expect(failRes.body.data.delivery.status).toBe('FAILED');
    expect(failRes.body.data.delivery.httpStatus).toBe(502);

    const listRes = await request(app)
      .get('/api/v1/n8n/webhooks/deliveries?direction=OUTBOUND')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data).toHaveLength(2);
  });

  it('authenticates signed inbound n8n callbacks and enforces idempotency on duplicate eventId', async () => {
    const eventId = crypto.randomUUID();
    const ts = new Date().toISOString();
    const rawBody = JSON.stringify({
      eventId,
      action: 'TRIGGER_AGENT',
      workspaceId,
      workflowId: 'wf-auto-research-66',
      executionId: 'exec-991',
      timestamp: ts,
      payload: { niche: 'Database Internals' },
    });
    const sig = signWebhookPayload({
      secret: webhookSecret,
      timestamp: ts,
      body: rawBody,
    });

    const first = await request(app)
      .post('/api/v1/n8n/webhooks/inbound')
      .set('Content-Type', 'application/json')
      .set(N8N_WEBHOOK_HEADERS.TIMESTAMP, ts)
      .set(N8N_WEBHOOK_HEADERS.SIGNATURE, sig)
      .set(N8N_WEBHOOK_HEADERS.EVENT_ID, eventId)
      .send(rawBody);

    expect(first.status).toBe(200);
    expect(first.body.data.accepted).toBe(true);
    expect(first.body.data.duplicate).toBe(false);
    expect(deliveryRepo.deliveries).toHaveLength(1);

    const replaySameEvent = await request(app)
      .post('/api/v1/n8n/webhooks/inbound')
      .set('Content-Type', 'application/json')
      .set(N8N_WEBHOOK_HEADERS.TIMESTAMP, ts)
      .set(N8N_WEBHOOK_HEADERS.SIGNATURE, sig)
      .set(N8N_WEBHOOK_HEADERS.EVENT_ID, eventId)
      .send(rawBody);

    expect(replaySameEvent.status).toBe(200);
    expect(replaySameEvent.body.data.duplicate).toBe(true);
    expect(deliveryRepo.deliveries).toHaveLength(1);
    expect(
      auditLogRepo.entries.some((e) => e.metadata?.['event'] === 'N8N_INBOUND_WEBHOOK_PROCESSED'),
    ).toBe(true);
  });

  it('rejects tampered inbound webhooks, expired timestamps, and unauthorized dispatches', async () => {
    const ts = new Date().toISOString();
    const body = JSON.stringify({
      eventId: crypto.randomUUID(),
      action: 'SYNC_CHANNEL',
      workspaceId,
      timestamp: ts,
      payload: {},
    });

    const badSig = await request(app)
      .post('/api/v1/n8n/webhooks/inbound')
      .set('Content-Type', 'application/json')
      .set(N8N_WEBHOOK_HEADERS.TIMESTAMP, ts)
      .set(N8N_WEBHOOK_HEADERS.SIGNATURE, 'sha256=' + '0'.repeat(64))
      .send(body);
    expect(badSig.status).toBe(401);
    expect(
      auditLogRepo.entries.some((e) => e.metadata?.['event'] === 'N8N_INBOUND_SIGNATURE_REJECTED'),
    ).toBe(true);

    const staleTs = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const staleSig = signWebhookPayload({
      secret: webhookSecret,
      timestamp: staleTs,
      body,
    });
    const staleRes = await request(app)
      .post('/api/v1/n8n/webhooks/inbound')
      .set('Content-Type', 'application/json')
      .set(N8N_WEBHOOK_HEADERS.TIMESTAMP, staleTs)
      .set(N8N_WEBHOOK_HEADERS.SIGNATURE, staleSig)
      .send(body);
    expect(staleRes.status).toBe(401);

    const viewerDispatch = await request(app)
      .post('/api/v1/n8n/webhooks/dispatch')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({ eventType: 'video.drafted', data: {} });
    expect(viewerDispatch.status).toBe(403);
  });
});
