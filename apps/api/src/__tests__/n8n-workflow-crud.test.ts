import { beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import {
  SubscriptionTier,
  UserRole,
  type ListN8nTriggerSubscriptionsQueryInput,
  type ListN8nWorkflowsQueryInput,
  type ListWebhookDeliveriesQueryInput,
  type UpdateN8nTriggerSubscriptionInput,
  type WebhookDeliveryDirection,
  type WebhookEventType,
} from '@yt-studio/shared';
import { AuditLogModel, type IAuditLogDocument } from '../models/audit-log.model.js';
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
import { N8nTemplateService } from '../services/n8n-template.service.js';
import { N8nTriggerDispatcherService } from '../services/n8n-trigger-dispatcher.service.js';
import { N8nWebhookService } from '../services/n8n-webhook.service.js';
import { N8nWorkflowService } from '../services/n8n-workflow.service.js';
import { signAccessToken } from '../utils/jwt.js';

class InMemoryN8nWorkflowRepository implements IN8nWorkflowRepository {
  public workflows: IN8nWorkflowDocument[] = [];
  public async createWorkflow(data: CreateN8nWorkflowRecord) {
    const doc = new N8nWorkflowModel({
      ...data,
      isDeleted: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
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
    query: Partial<ListN8nWorkflowsQueryInput> = {},
  ): Promise<PaginatedResult<IN8nWorkflowDocument>> {
    const filtered = this.workflows.filter((w) => {
      if (w.workspaceId !== workspaceId || w.isDeleted) return false;
      if (query.channelId && w.channelId !== query.channelId) return false;
      if (query.templateId && w.templateId !== query.templateId) return false;
      if (query.active !== undefined && w.active !== query.active) return false;
      if (query.search && !w.name.toLowerCase().includes(query.search.toLowerCase())) {
        return false;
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
  public async updateInWorkspace(
    workspaceId: string,
    workflowId: string,
    patch: UpdateN8nWorkflowPatch,
  ) {
    const doc = await this.findByIdInWorkspace(workspaceId, workflowId);
    if (!doc) return null;
    if (patch.name !== undefined) doc.name = patch.name;
    if (patch.active !== undefined) doc.active = patch.active;
    if (patch.webhookPath !== undefined) doc.webhookPath = patch.webhookPath;
    if (patch.triggerEvents !== undefined) doc.triggerEvents = patch.triggerEvents;
    if (patch.triggerSubscriptionId !== undefined) {
      doc.triggerSubscriptionId = patch.triggerSubscriptionId;
    }
    if (patch.nodeCount !== undefined) doc.nodeCount = patch.nodeCount;
    if (patch.nodesSummary !== undefined) doc.nodesSummary = patch.nodesSummary;
    if (patch.blueprintSnapshot !== undefined) {
      doc.blueprintSnapshot = patch.blueprintSnapshot;
    }
    if (patch.syncStatus !== undefined) doc.syncStatus = patch.syncStatus;
    if (patch.lastSyncedAt !== undefined) doc.lastSyncedAt = patch.lastSyncedAt;
    doc.updatedAt = new Date();
    return doc;
  }
  public async softDeleteInWorkspace(workspaceId: string, workflowId: string) {
    const doc = await this.findByIdInWorkspace(workspaceId, workflowId);
    if (!doc) return null;
    doc.isDeleted = true;
    doc.active = false;
    doc.deletedAt = new Date();
    return doc;
  }
}

class InMemoryTriggerSubRepository implements IN8nTriggerSubscriptionRepository {
  public subs: IN8nTriggerSubscriptionDocument[] = [];
  public async createSubscription(data: CreateN8nTriggerSubscriptionRecord) {
    const doc = new N8nTriggerSubscriptionModel({ ...data, triggerCount: 0, isDeleted: false });
    this.subs.push(doc);
    return doc;
  }
  public async findByIdInWorkspace(workspaceId: string, subscriptionId: string) {
    return (
      this.subs.find(
        (s) => String(s._id) === subscriptionId && s.workspaceId === workspaceId && !s.isDeleted,
      ) ?? null
    );
  }
  public async findByNameInWorkspace(workspaceId: string, name: string) {
    return (
      this.subs.find(
        (s) => s.workspaceId === workspaceId && s.name === name && !s.isDeleted,
      ) ?? null
    );
  }
  public async listByWorkspace(
    workspaceId: string,
    _q?: Partial<ListN8nTriggerSubscriptionsQueryInput>,
  ): Promise<PaginatedResult<IN8nTriggerSubscriptionDocument>> {
    const data = this.subs.filter((s) => s.workspaceId === workspaceId && !s.isDeleted);
    return { data, total: data.length, page: 1, limit: 20, totalPages: 1 };
  }
  public async updateInWorkspace(
    workspaceId: string,
    subscriptionId: string,
    patch: UpdateN8nTriggerSubscriptionInput,
  ) {
    const doc = await this.findByIdInWorkspace(workspaceId, subscriptionId);
    if (!doc) return null;
    if (patch.enabled !== undefined) doc.enabled = patch.enabled;
    if (patch.webhookPath !== undefined) doc.webhookPath = patch.webhookPath;
    if (patch.eventTypes !== undefined) doc.eventTypes = patch.eventTypes;
    return doc;
  }
  public async softDeleteInWorkspace(workspaceId: string, subscriptionId: string) {
    const doc = await this.findByIdInWorkspace(workspaceId, subscriptionId);
    if (!doc) return null;
    doc.isDeleted = true;
    return doc;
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

describe('Phase 69: Workflow CRUD via n8n API', () => {
  let app: express.Express;
  let workspaceRepo: InMemoryWorkspaceRepository;
  let subRepo: InMemoryTriggerSubRepository;
  let auditLogRepo: InMemoryAuditLogRepository;
  let starterWorkspaceId: string;
  let otherWorkspaceId: string;
  let ownerToken: string;
  let viewerToken: string;
  let remoteStore: Map<string, { id: string; name: string; active: boolean; nodes: unknown[] }>;
  let remoteSeq: number;

  beforeEach(async () => {
    workspaceRepo = new InMemoryWorkspaceRepository();
    const workflowRepo = new InMemoryN8nWorkflowRepository();
    subRepo = new InMemoryTriggerSubRepository();
    auditLogRepo = new InMemoryAuditLogRepository();
    remoteStore = new Map();
    remoteSeq = 100;

    const ws1 = await workspaceRepo.createWorkspace({
      name: 'Starter Studio',
      slug: 'starter-studio',
      ownerId: 'owner-69',
      tier: SubscriptionTier.STARTER,
      members: [
        { userId: 'owner-69', role: UserRole.OWNER, joinedAt: new Date() },
        { userId: 'viewer-69', role: UserRole.VIEWER, joinedAt: new Date() },
      ],
      quotaConfig: {
        dailyQuotaLimit: 10000,
        reservedUploadQuota: 1600,
        circuitBreakerPercent: 80,
      },
    });
    starterWorkspaceId = String(ws1._id);

    const ws2 = await workspaceRepo.createWorkspace({
      name: 'Other Studio',
      slug: 'other-studio',
      ownerId: 'owner-69',
      tier: SubscriptionTier.PRO,
      members: [{ userId: 'owner-69', role: UserRole.OWNER, joinedAt: new Date() }],
      quotaConfig: {
        dailyQuotaLimit: 10000,
        reservedUploadQuota: 1600,
        circuitBreakerPercent: 80,
      },
    });
    otherWorkspaceId = String(ws2._id);

    const client = new N8nClientService({
      apiBaseUrl: 'http://n8n.internal:5678',
      webhookUrl: 'http://n8n.internal:5678',
      apiKey: 'phase69_n8n_api_key_with_32_chars',
      fetchImpl: async (input, init) => {
        const url = new URL(String(input));
        const method = (init?.method ?? 'GET').toUpperCase();
        const pathname = url.pathname;

        if (pathname === '/api/v1/workflows' && method === 'POST') {
          const payload = JSON.parse(String(init?.body ?? '{}')) as {
            name: string;
            nodes: unknown[];
          };
          remoteSeq += 1;
          const id = `n8n-wf-${remoteSeq}`;
          const rec = { id, name: payload.name, active: false, nodes: payload.nodes };
          remoteStore.set(id, rec);
          return new Response(JSON.stringify(rec), { status: 201 });
        }

        if (pathname === '/api/v1/workflows' && method === 'GET') {
          return new Response(
            JSON.stringify({ data: Array.from(remoteStore.values()) }),
            { status: 200 },
          );
        }

        const activateMatch = /^\/api\/v1\/workflows\/([^/]+)\/(activate|deactivate)$/.exec(
          pathname,
        );
        if (activateMatch && method === 'POST') {
          const id = decodeURIComponent(activateMatch[1]!);
          const rec = remoteStore.get(id);
          if (!rec) return new Response('{"message":"Not found"}', { status: 404 });
          rec.active = activateMatch[2] === 'activate';
          return new Response(JSON.stringify(rec), { status: 200 });
        }

        const itemMatch = /^\/api\/v1\/workflows\/([^/]+)$/.exec(pathname);
        if (itemMatch) {
          const id = decodeURIComponent(itemMatch[1]!);
          const rec = remoteStore.get(id);
          if (!rec) return new Response('{"message":"Not found"}', { status: 404 });
          if (method === 'GET') return new Response(JSON.stringify(rec), { status: 200 });
          if (method === 'PUT') {
            const payload = JSON.parse(String(init?.body ?? '{}')) as {
              name?: string;
              nodes?: unknown[];
            };
            if (payload.name) rec.name = payload.name;
            if (payload.nodes) rec.nodes = payload.nodes;
            return new Response(JSON.stringify(rec), { status: 200 });
          }
          if (method === 'DELETE') {
            remoteStore.delete(id);
            return new Response('{"deleted":true}', { status: 200 });
          }
        }

        return new Response('{"message":"Unknown"}', { status: 404 });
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
      subRepo,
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

    const controller = new N8nController(
      client,
      auditService,
      webhooks,
      triggers,
      templates,
      workflows,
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
      sub: 'owner-69',
      email: 'owner@ytstudio.local',
      role: UserRole.OWNER,
    });
    viewerToken = signAccessToken({
      sub: 'viewer-69',
      email: 'viewer@ytstudio.local',
      role: UserRole.VIEWER,
    });
  });

  it('creates workflows from curated templates, syncs activation & trigger state, updates, and deletes via n8n API', async () => {
    const created = await request(app)
      .post('/api/v1/n8n/workflows')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', starterWorkspaceId)
      .send({
        templateId: 'discord-video-milestone-alert',
        customName: 'Release Alerts v1',
        activate: true,
        parameters: {
          discordWebhookUrl: 'https://discord.com/api/webhooks/69/abc',
        },
      });

    expect(created.status).toBe(201);
    const wf = created.body.data.workflow;
    expect(wf.name).toBe('Release Alerts v1');
    expect(wf.active).toBe(true);
    expect(wf.n8nWorkflowId).toBe('n8n-wf-101');
    expect(remoteStore.get('n8n-wf-101')?.active).toBe(true);
    expect(subRepo.subs[0]?.enabled).toBe(true);

    // Remote deactivation toggles both remote n8n workflow and linked trigger subscription
    const deact = await request(app)
      .post(`/api/v1/n8n/workflows/${wf.id}/deactivate`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', starterWorkspaceId)
      .send({});
    expect(deact.status).toBe(200);
    expect(deact.body.data.workflow.active).toBe(false);
    expect(remoteStore.get('n8n-wf-101')?.active).toBe(false);
    expect(subRepo.subs[0]?.enabled).toBe(false);

    // PUT update workflow name
    const updated = await request(app)
      .put(`/api/v1/n8n/workflows/${wf.id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', starterWorkspaceId)
      .send({ name: 'Release Alerts v2', active: true });
    expect(updated.status).toBe(200);
    expect(updated.body.data.workflow.name).toBe('Release Alerts v2');
    expect(updated.body.data.workflow.active).toBe(true);

    // Cross-tenant isolation check
    const crossTenant = await request(app)
      .get(`/api/v1/n8n/workflows/${wf.id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', otherWorkspaceId);
    expect(crossTenant.status).toBe(404);

    // DELETE removes upstream n8n workflow and linked trigger subscription
    const deleted = await request(app)
      .delete(`/api/v1/n8n/workflows/${wf.id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', starterWorkspaceId);
    expect(deleted.status).toBe(200);
    expect(remoteStore.has('n8n-wf-101')).toBe(false);
    expect(subRepo.subs[0]?.isDeleted).toBe(true);
  });

  it('enforces tier workflow limits, blocks excluded shell nodes, and checks RBAC', async () => {
    const viewerForbidden = await request(app)
      .post('/api/v1/n8n/workflows')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', starterWorkspaceId)
      .send({ templateId: 'new-video-ai-seo-packaging' });
    expect(viewerForbidden.status).toBe(403);

    const dangerous = await request(app)
      .post('/api/v1/n8n/workflows')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', starterWorkspaceId)
      .send({
        blueprint: {
          name: 'Unsafe Shell Workflow',
          nodes: [
            {
              id: 'n1',
              name: 'Webhook',
              type: 'n8n-nodes-base.webhook',
              typeVersion: 2,
              position: [100, 100],
              parameters: { path: 'unsafe' },
            },
            {
              id: 'n2',
              name: 'Shell',
              type: 'n8n-nodes-base.executeCommand',
              typeVersion: 1,
              position: [300, 100],
              parameters: { command: 'rm -rf /' },
            },
          ],
          connections: {},
        },
      });
    expect(dangerous.status).toBe(400);
    expect(String(dangerous.body.error?.message)).toContain('forbidden n8n node type');

    // Starter tier allows 2 workflows max -> 3rd returns 403 WORKFLOW_LIMIT_REACHED
    await request(app)
      .post('/api/v1/n8n/workflows')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', starterWorkspaceId)
      .send({ templateId: 'new-video-ai-seo-packaging', customName: 'WF 1' });
    await request(app)
      .post('/api/v1/n8n/workflows')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', starterWorkspaceId)
      .send({ templateId: 'new-video-ai-seo-packaging', customName: 'WF 2' });

    const limitHit = await request(app)
      .post('/api/v1/n8n/workflows')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', starterWorkspaceId)
      .send({ templateId: 'new-video-ai-seo-packaging', customName: 'WF 3' });
    expect(limitHit.status).toBe(403);
    expect(limitHit.body.error?.code).toBe('WORKFLOW_LIMIT_REACHED');
  });
});
