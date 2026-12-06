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

  public async createWorkflow(
    data: CreateN8nWorkflowRecord,
  ): Promise<IN8nWorkflowDocument> {
    const doc = new N8nWorkflowModel({
      ...data,
      currentVersion: data.currentVersion ?? 1,
      versions: data.versions ?? [],
      isDeleted: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    this.workflows.push(doc);
    return doc;
  }

  public async findByIdInWorkspace(
    workspaceId: string,
    workflowId: string,
  ): Promise<IN8nWorkflowDocument | null> {
    return (
      this.workflows.find(
        (w) =>
          String(w._id) === workflowId &&
          w.workspaceId === workspaceId &&
          !w.isDeleted,
      ) ?? null
    );
  }

  public async findByN8nIdInWorkspace(
    workspaceId: string,
    n8nWorkflowId: string,
  ): Promise<IN8nWorkflowDocument | null> {
    return (
      this.workflows.find(
        (w) =>
          w.workspaceId === workspaceId &&
          w.n8nWorkflowId === n8nWorkflowId &&
          !w.isDeleted,
      ) ?? null
    );
  }

  public async countInWorkspace(workspaceId: string): Promise<number> {
    return this.workflows.filter(
      (w) => w.workspaceId === workspaceId && !w.isDeleted,
    ).length;
  }

  public async listByWorkspace(
    workspaceId: string,
    query: Partial<ListN8nWorkflowsQueryInput> = {},
  ): Promise<PaginatedResult<IN8nWorkflowDocument>> {
    const filtered = this.workflows.filter(
      (w) => w.workspaceId === workspaceId && !w.isDeleted,
    );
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
  ): Promise<IN8nWorkflowDocument | null> {
    const doc = await this.findByIdInWorkspace(workspaceId, workflowId);
    if (!doc) return null;
    Object.assign(doc, patch, { updatedAt: new Date() });
    return doc;
  }

  public async softDeleteInWorkspace(
    workspaceId: string,
    workflowId: string,
  ): Promise<IN8nWorkflowDocument | null> {
    const doc = await this.findByIdInWorkspace(workspaceId, workflowId);
    if (!doc) return null;
    doc.isDeleted = true;
    return doc;
  }
}

class InMemoryTriggerSubRepository implements IN8nTriggerSubscriptionRepository {
  public subs: IN8nTriggerSubscriptionDocument[] = [];
  public async createSubscription(data: CreateN8nTriggerSubscriptionRecord) {
    const doc = new N8nTriggerSubscriptionModel({
      ...data,
      triggerCount: 0,
      isDeleted: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    this.subs.push(doc);
    return doc;
  }
  public async findByIdInWorkspace(workspaceId: string, id: string) {
    return (
      this.subs.find(
        (s) => String(s._id) === id && s.workspaceId === workspaceId && !s.isDeleted,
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
    query: Partial<ListN8nTriggerSubscriptionsQueryInput> = {},
  ): Promise<PaginatedResult<IN8nTriggerSubscriptionDocument>> {
    const data = this.subs.filter((s) => s.workspaceId === workspaceId && !s.isDeleted);
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    return { data, total: data.length, page, limit, totalPages: 1 };
  }
  public async findMatchingActive() {
    return [];
  }
  public async updateInWorkspace(
    workspaceId: string,
    id: string,
    patch: UpdateN8nTriggerSubscriptionInput,
  ) {
    const doc = await this.findByIdInWorkspace(workspaceId, id);
    if (!doc) return null;
    Object.assign(doc, patch);
    return doc;
  }
  public async recordTriggered() {
    return;
  }
  public async softDeleteInWorkspace() {
    return null;
  }
}

class InMemoryWebhookDeliveryRepository implements IWebhookDeliveryRepository {
  public async findByEventId(
    _w: string,
    _d: WebhookDeliveryDirection,
    _e: string,
  ) {
    return null;
  }
  public async createDelivery(data: CreateWebhookDeliveryRecord) {
    return new WebhookDeliveryModel(data);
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

describe('Phase 73: n8n Workflow versioning, rollback, and portable import/export API', () => {
  let app: express.Express;
  let proWorkspaceId: string;
  let starterWorkspaceId: string;
  let auditLogRepo: InMemoryAuditLogRepository;
  let remoteStore: Map<string, { id: string; name: string; active: boolean; nodes: unknown[] }>;
  let remoteSeq: number;
  let ownerToken: string;
  let viewerToken: string;
  let foreignToken: string;

  beforeEach(async () => {
    const workspaceRepo = new InMemoryWorkspaceRepository();
    const workflowRepo = new InMemoryN8nWorkflowRepository();
    auditLogRepo = new InMemoryAuditLogRepository();
    remoteStore = new Map();
    remoteSeq = 730;

    const proWs = await workspaceRepo.createWorkspace({
      name: 'Pro Versioning Studio',
      slug: 'pro-versioning-studio',
      ownerId: 'owner-73',
      tier: SubscriptionTier.PRO,
      members: [
        { userId: 'owner-73', role: UserRole.OWNER, joinedAt: new Date() },
        { userId: 'viewer-73', role: UserRole.VIEWER, joinedAt: new Date() },
      ],
      quotaConfig: {
        dailyQuotaLimit: 10000,
        reservedUploadQuota: 1600,
        circuitBreakerPercent: 80,
      },
    });
    proWorkspaceId = String(proWs._id);

    const starterWs = await workspaceRepo.createWorkspace({
      name: 'Starter Import Studio',
      slug: 'starter-import-studio',
      ownerId: 'foreign-73',
      tier: SubscriptionTier.STARTER,
      members: [{ userId: 'foreign-73', role: UserRole.OWNER, joinedAt: new Date() }],
      quotaConfig: {
        dailyQuotaLimit: 10000,
        reservedUploadQuota: 1600,
        circuitBreakerPercent: 80,
      },
    });
    starterWorkspaceId = String(starterWs._id);

    const client = new N8nClientService({
      apiBaseUrl: 'http://n8n.internal:5678',
      webhookUrl: 'http://n8n.internal:5678',
      apiKey: 'phase73_n8n_api_key_with_32_chars',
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
          if (method === 'PUT') {
            const payload = JSON.parse(String(init?.body ?? '{}')) as {
              name?: string;
              nodes?: unknown[];
            };
            if (payload.name) rec.name = payload.name;
            if (payload.nodes) rec.nodes = payload.nodes;
            return new Response(JSON.stringify(rec), { status: 200 });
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
      sub: 'owner-73',
      email: 'owner@ytstudio.local',
      role: UserRole.OWNER,
    });
    viewerToken = signAccessToken({
      sub: 'viewer-73',
      email: 'viewer@ytstudio.local',
      role: UserRole.VIEWER,
    });
    foreignToken = signAccessToken({
      sub: 'foreign-73',
      email: 'foreign@ytstudio.local',
      role: UserRole.OWNER,
    });
  });

  it('tracks immutable workflow versions across create/update and restores prior snapshot via rollback', async () => {
    const created = await request(app)
      .post('/api/v1/n8n/workflows')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', proWorkspaceId)
      .send({
        templateId: 'discord-video-milestone-alert',
        customName: 'Milestone Dispatcher v1',
        activate: true,
        changelog: 'Baseline milestone flow',
        parameters: {
          discordWebhookUrl: 'https://discord.com/api/webhooks/73/abc',
        },
      });

    expect(created.status).toBe(201);
    const workflowId = created.body.data.workflow.id as string;
    const n8nWorkflowId = created.body.data.workflow.n8nWorkflowId as string;
    expect(created.body.data.workflow.currentVersion).toBe(1);

    const updated = await request(app)
      .put(`/api/v1/n8n/workflows/${workflowId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', proWorkspaceId)
      .send({
        name: 'Milestone Dispatcher v2 (Experimental)',
        active: false,
        changelog: 'Renamed and paused for tuning',
      });

    expect(updated.status).toBe(200);
    expect(updated.body.data.workflow.currentVersion).toBe(2);
    expect(updated.body.data.workflow.active).toBe(false);

    const versionsRes = await request(app)
      .get(`/api/v1/n8n/workflows/${workflowId}/versions`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', proWorkspaceId);

    expect(versionsRes.status).toBe(200);
    expect(versionsRes.body.data.currentVersion).toBe(2);
    expect(versionsRes.body.data.versions.map((v: { version: number }) => v.version)).toEqual([
      2, 1,
    ]);
    expect(versionsRes.body.data.versions[0].changelog).toBe(
      'Renamed and paused for tuning',
    );

    const viewerRollbackDenied = await request(app)
      .post(`/api/v1/n8n/workflows/${workflowId}/rollback`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', proWorkspaceId)
      .send({ targetVersion: 1 });
    expect(viewerRollbackDenied.status).toBe(403);

    const rollbackOk = await request(app)
      .post(`/api/v1/n8n/workflows/${workflowId}/rollback`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', proWorkspaceId)
      .send({
        targetVersion: 1,
        changelog: 'Restore verified v1 configuration',
      });

    expect(rollbackOk.status).toBe(200);
    expect(rollbackOk.body.data).toMatchObject({
      rolledBackFromVersion: 2,
      targetVersion: 1,
      currentVersion: 3,
    });
    expect(rollbackOk.body.data.workflow.name).toBe('Milestone Dispatcher v1');
    expect(rollbackOk.body.data.workflow.active).toBe(true);
    expect(remoteStore.get(n8nWorkflowId)?.name).toBe('Milestone Dispatcher v1');
    expect(remoteStore.get(n8nWorkflowId)?.active).toBe(true);

    const missingVer = await request(app)
      .post(`/api/v1/n8n/workflows/${workflowId}/rollback`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', proWorkspaceId)
      .send({ targetVersion: 99 });
    expect(missingVer.status).toBe(404);
  });

  it('exports scrubbed portable bundles, imports into another workspace, rejects unsafe nodes, and enforces tenant + tier rules', async () => {
    const created = await request(app)
      .post('/api/v1/n8n/workflows')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', proWorkspaceId)
      .send({
        customName: 'Custom Notifier',
        webhookPath: 'webhook/custom-notifier',
        triggerEvents: ['video.published'],
        blueprint: {
          name: 'Custom Notifier',
          active: false,
          nodes: [
            {
              id: 'n1',
              name: 'YT Trigger Webhook',
              type: 'n8n-nodes-base.webhook',
              typeVersion: 2,
              position: [200, 300],
              parameters: { path: 'custom-notifier' },
            },
            {
              id: 'n2',
              name: 'Relay with Header',
              type: 'n8n-nodes-base.httpRequest',
              typeVersion: 4,
              position: [450, 300],
              parameters: {
                authorizationHeader: 'Bearer sk-proj-secret1234567890abcdef',
              },
            },
          ],
          connections: {},
          settings: { executionOrder: 'v1' },
        },
      });
    expect(created.status).toBe(201);
    const sourceWorkflowId = created.body.data.workflow.id as string;

    const exportRes = await request(app)
      .get(`/api/v1/n8n/workflows/${sourceWorkflowId}/export`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', proWorkspaceId);

    expect(exportRes.status).toBe(200);
    const bundle = exportRes.body.data.bundle;
    expect(bundle.schemaVersion).toBe('yt-studio-n8n-workflow/v1');
    expect(bundle.versions).toHaveLength(1);
    expect(
      bundle.n8nJson.nodes[1].parameters.authorizationHeader,
    ).not.toContain('sk-proj-secret1234567890abcdef');

    const foreignExportDenied = await request(app)
      .get(`/api/v1/n8n/workflows/${sourceWorkflowId}/export`)
      .set('Authorization', `Bearer ${foreignToken}`)
      .set('x-workspace-id', starterWorkspaceId);
    expect(foreignExportDenied.status).toBe(404);

    // Import bundle into STARTER workspace (limit = 1 workflow) preserving version lineage
    const importedRes = await request(app)
      .post('/api/v1/n8n/workflows/import')
      .set('Authorization', `Bearer ${foreignToken}`)
      .set('x-workspace-id', starterWorkspaceId)
      .send({
        bundle,
        customName: 'Starter Imported Notifier',
        preserveVersionHistory: true,
        activate: true,
      });

    expect(importedRes.status).toBe(201);
    expect(importedRes.body.data.importedFromVersionHistory).toBe(1);
    expect(importedRes.body.data.workflow.name).toBe('Starter Imported Notifier');
    expect(importedRes.body.data.workflow.currentVersion).toBe(2);
    expect(importedRes.body.data.workflow.active).toBe(true);

    // Import raw n8n JSON as 2nd workflow in STARTER workspace (limit = 2)
    const rawImport = await request(app)
      .post('/api/v1/n8n/workflows/import')
      .set('Authorization', `Bearer ${foreignToken}`)
      .set('x-workspace-id', starterWorkspaceId)
      .send({
        n8nJson: bundle.n8nJson,
        customName: 'Starter Raw Imported Notifier',
      });
    expect(rawImport.status).toBe(201);
    expect(rawImport.body.data.importedFromVersionHistory).toBe(0);
    expect(rawImport.body.data.workflow.currentVersion).toBe(1);

    // STARTER tier limit (2) blocks 3rd import
    const limitExceeded = await request(app)
      .post('/api/v1/n8n/workflows/import')
      .set('Authorization', `Bearer ${foreignToken}`)
      .set('x-workspace-id', starterWorkspaceId)
      .send({
        n8nJson: bundle.n8nJson,
      });
    expect(limitExceeded.status).toBe(403);
    expect(limitExceeded.body.error.code).toBe('WORKFLOW_LIMIT_REACHED');

    // Rejects forbidden shell execution node inside raw imported JSON
    const unsafeImport = await request(app)
      .post('/api/v1/n8n/workflows/import')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', proWorkspaceId)
      .send({
        n8nJson: {
          name: 'Malicious Command Workflow',
          active: false,
          nodes: [
            {
              id: 'u1',
              name: 'Webhook Trigger',
              type: 'n8n-nodes-base.webhook',
              typeVersion: 2,
              position: [100, 100],
              parameters: { path: 'evil' },
            },
            {
              id: 'u2',
              name: 'Host Shell',
              type: 'n8n-nodes-base.executeCommand',
              typeVersion: 1,
              position: [320, 100],
              parameters: { command: 'env' },
            },
          ],
          connections: {},
          settings: { executionOrder: 'v1' },
        },
      });
    expect(unsafeImport.status).toBe(400);

    expect(
      auditLogRepo.entries.some(
        (entry) => entry.metadata?.['event'] === 'N8N_WORKFLOW_IMPORTED',
      ),
    ).toBe(true);
    expect(
      auditLogRepo.entries.some(
        (entry) => entry.metadata?.['event'] === 'N8N_WORKFLOW_EXPORTED',
      ),
    ).toBe(true);
  });
});
