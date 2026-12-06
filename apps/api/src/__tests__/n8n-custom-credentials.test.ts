import { beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import {
  SubscriptionTier,
  UserRole,
  type ListN8nCredentialsQueryInput,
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
  N8nCredentialModel,
  type IN8nCredentialDocument,
} from '../models/n8n-credential.model.js';
import { type IN8nExecutionLogDocument } from '../models/n8n-execution-log.model.js';
import {
  N8nTriggerSubscriptionModel,
  type IN8nTriggerSubscriptionDocument,
} from '../models/n8n-trigger-subscription.model.js';
import { type IN8nWorkflowDocument } from '../models/n8n-workflow.model.js';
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
  type CreateN8nCredentialRecord,
  type IN8nCredentialRepository,
} from '../repositories/n8n-credential.repository.js';
import { type IN8nExecutionLogRepository } from '../repositories/n8n-execution-log.repository.js';
import {
  type CreateN8nTriggerSubscriptionRecord,
  type IN8nTriggerSubscriptionRepository,
} from '../repositories/n8n-trigger-subscription.repository.js';
import { type IN8nWorkflowRepository } from '../repositories/n8n-workflow.repository.js';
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
import { N8nCredentialService } from '../services/n8n-credential.service.js';
import { N8nExecutionService } from '../services/n8n-execution.service.js';
import { N8nTemplateService } from '../services/n8n-template.service.js';
import { N8nTriggerDispatcherService } from '../services/n8n-trigger-dispatcher.service.js';
import { N8nWebhookService } from '../services/n8n-webhook.service.js';
import { N8nWorkflowService } from '../services/n8n-workflow.service.js';
import { TokenEncryptionService } from '../services/token-encryption.service.js';
import { signAccessToken } from '../utils/jwt.js';

class InMemoryN8nCredentialRepository implements IN8nCredentialRepository {
  public docs: IN8nCredentialDocument[] = [];
  public async createCredential(data: CreateN8nCredentialRecord) {
    const doc = new N8nCredentialModel({
      ...data,
      isDeleted: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    this.docs.push(doc);
    return doc;
  }
  public async findByIdInWorkspace(workspaceId: string, credentialId: string) {
    return (
      this.docs.find(
        (c) => String(c._id) === credentialId && c.workspaceId === workspaceId && !c.isDeleted,
      ) ?? null
    );
  }
  public async findByNameInWorkspace(workspaceId: string, name: string) {
    return (
      this.docs.find(
        (c) => c.workspaceId === workspaceId && c.name === name.trim() && !c.isDeleted,
      ) ?? null
    );
  }
  public async listByWorkspace(
    workspaceId: string,
    query: Partial<ListN8nCredentialsQueryInput> = {},
  ): Promise<PaginatedResult<IN8nCredentialDocument>> {
    const filtered = this.docs.filter((c) => {
      if (c.workspaceId !== workspaceId || c.isDeleted) return false;
      if (query.type && c.credentialType !== query.type) return false;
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
  public async softDeleteInWorkspace(workspaceId: string, credentialId: string) {
    const doc = await this.findByIdInWorkspace(workspaceId, credentialId);
    if (!doc) return null;
    doc.isDeleted = true;
    return doc;
  }
}

class InMemoryN8nWorkflowRepository implements IN8nWorkflowRepository {
  public async createWorkflow(): Promise<IN8nWorkflowDocument> {
    throw new Error('not needed');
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
    _w: string,
    _q?: Partial<ListN8nWorkflowsQueryInput>,
  ): Promise<PaginatedResult<IN8nWorkflowDocument>> {
    return { data: [], total: 0, page: 1, limit: 20, totalPages: 1 };
  }
  public async updateInWorkspace() {
    return null;
  }
  public async softDeleteInWorkspace() {
    return null;
  }
}

class InMemoryExecutionLogRepository implements IN8nExecutionLogRepository {
  public async upsertExecutionLog(): Promise<IN8nExecutionLogDocument> {
    throw new Error('not needed');
  }
  public async findByIdInWorkspace() {
    return null;
  }
  public async listByWorkspace(
    _w: string,
    _q?: Partial<ListN8nExecutionsQueryInput>,
  ): Promise<PaginatedResult<IN8nExecutionLogDocument>> {
    return { data: [], total: 0, page: 1, limit: 20, totalPages: 1 };
  }
  public async getSummaryInWorkspace() {
    return { total: 0, succeeded: 0, failed: 0, running: 0, averageDurationMs: 0 };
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

describe('Phase 71: Custom n8n nodes & encrypted credential provisioning API', () => {
  let app: express.Express;
  let credRepo: InMemoryN8nCredentialRepository;
  let auditLogRepo: InMemoryAuditLogRepository;
  let encryption: TokenEncryptionService;
  let remoteCreds: Map<string, { id: string; name: string; type: string; data: unknown }>;
  let workspaceId: string;
  let otherWorkspaceId: string;
  let ownerToken: string;
  let viewerToken: string;

  beforeEach(async () => {
    const workspaceRepo = new InMemoryWorkspaceRepository();
    credRepo = new InMemoryN8nCredentialRepository();
    auditLogRepo = new InMemoryAuditLogRepository();
    remoteCreds = new Map();
    encryption = new TokenEncryptionService(
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    );

    const ws1 = await workspaceRepo.createWorkspace({
      name: 'Creds Studio',
      slug: 'creds-studio',
      ownerId: 'owner-71',
      tier: SubscriptionTier.PRO,
      members: [
        { userId: 'owner-71', role: UserRole.OWNER, joinedAt: new Date() },
        { userId: 'viewer-71', role: UserRole.VIEWER, joinedAt: new Date() },
      ],
      quotaConfig: {
        dailyQuotaLimit: 10000,
        reservedUploadQuota: 1600,
        circuitBreakerPercent: 80,
      },
    });
    workspaceId = String(ws1._id);

    const ws2 = await workspaceRepo.createWorkspace({
      name: 'Other Creds Studio',
      slug: 'other-creds-studio',
      ownerId: 'owner-71',
      tier: SubscriptionTier.PRO,
      members: [{ userId: 'owner-71', role: UserRole.OWNER, joinedAt: new Date() }],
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
      apiKey: 'phase71_n8n_api_key_with_32_chars',
      webhookSecret: 'phase71_webhook_secret_with_32chars',
      fetchImpl: async (input, init) => {
        const url = new URL(String(input));
        const method = (init?.method ?? 'GET').toUpperCase();
        if (url.pathname === '/api/v1/credentials' && method === 'POST') {
          const payload = JSON.parse(String(init?.body ?? '{}')) as {
            name: string;
            type: string;
            data: unknown;
          };
          const rec = { id: 'n8n-cred-71', ...payload };
          remoteCreds.set(rec.id, rec);
          return new Response(JSON.stringify(rec), { status: 201 });
        }
        const delMatch = /^\/api\/v1\/credentials\/([^/]+)$/.exec(url.pathname);
        if (delMatch && method === 'DELETE') {
          remoteCreds.delete(decodeURIComponent(delMatch[1]!));
          return new Response('{"deleted":true}', { status: 200 });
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
    const workflowRepo = new InMemoryN8nWorkflowRepository();
    const workflows = new N8nWorkflowService({
      workflowRepo,
      workspaceRepo,
      client,
      templates,
      triggers,
      audit: auditService,
    });
    const executions = new N8nExecutionService({
      execRepo: new InMemoryExecutionLogRepository(),
      workflowRepo,
      client,
      audit: auditService,
    });
    const credentials = new N8nCredentialService({
      credRepo,
      client,
      encryption,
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
      credentials,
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
      sub: 'owner-71',
      email: 'owner@ytstudio.local',
      role: UserRole.OWNER,
    });
    viewerToken = signAccessToken({
      sub: 'viewer-71',
      email: 'viewer@ytstudio.local',
      role: UserRole.VIEWER,
    });
  });

  it('exposes custom platform node & credential manifests at GET /api/v1/n8n/nodes/custom', async () => {
    const res = await request(app)
      .get('/api/v1/n8n/nodes/custom')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);

    expect(res.status).toBe(200);
    expect(res.body.data.manifest.packageName).toBe('@yt-studio/n8n-nodes');
    expect(res.body.data.manifest.nodes.map((n: { name: string }) => n.name)).toEqual([
      'ytStudioAction',
      'ytStudioTrigger',
    ]);
    expect(res.body.data.manifest.credentials[0]?.name).toBe('ytStudioApi');
  });

  it('provisions encrypted ytStudioApi credentials without leaking plaintext secrets and enforces RBAC', async () => {
    const viewerDenied = await request(app)
      .post('/api/v1/n8n/credentials')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        name: 'Primary Studio Cred',
        type: 'ytStudioApi',
        accessToken: 'super-secret-jwt-access-token-71',
      });
    expect(viewerDenied.status).toBe(403);

    const created = await request(app)
      .post('/api/v1/n8n/credentials')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        name: 'Primary Studio Cred',
        type: 'ytStudioApi',
        accessToken: 'super-secret-jwt-access-token-71',
        includeWebhookSecret: true,
      });

    expect(created.status).toBe(201);
    const credDto = created.body.data.credential;
    expect(credDto.n8nCredentialId).toBe('n8n-cred-71');
    expect(JSON.stringify(created.body)).not.toContain('super-secret-jwt-access-token-71');
    expect(JSON.stringify(created.body)).not.toContain('phase71_webhook_secret_with_32chars');
    expect(credDto.encryptedPayload).toBeUndefined();

    // Verify encrypted rest storage + decryption with workspace AAD
    const stored = credRepo.docs[0]!;
    expect(stored.encryptedPayload?.ciphertext).toBeDefined();
    const decrypted = JSON.parse(
      encryption.decrypt(stored.encryptedPayload!, workspaceId),
    ) as Record<string, string>;
    expect(decrypted['accessToken']).toBe('super-secret-jwt-access-token-71');
    expect(decrypted['webhookSecret']).toBe('phase71_webhook_secret_with_32chars');

    expect(
      auditLogRepo.entries.some((e) => e.metadata?.['event'] === 'N8N_CREDENTIAL_PROVISIONED'),
    ).toBe(true);

    // Cross-tenant isolation on DELETE
    const crossTenantDel = await request(app)
      .delete(`/api/v1/n8n/credentials/${credDto.id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', otherWorkspaceId);
    expect(crossTenantDel.status).toBe(404);

    // Owner DELETE cleans up upstream n8n credential + local doc
    const delRes = await request(app)
      .delete(`/api/v1/n8n/credentials/${credDto.id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId);
    expect(delRes.status).toBe(200);
    expect(remoteCreds.has('n8n-cred-71')).toBe(false);
  });
});
