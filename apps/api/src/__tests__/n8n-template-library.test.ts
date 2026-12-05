import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import {
  N8nWorkflowBlueprintSchema,
  SubscriptionTier,
  UserRole,
  type ListN8nTriggerSubscriptionsQueryInput,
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
import {
  EXCLUDED_N8N_NODE_TYPES,
  N8nTemplateService,
} from '../services/n8n-template.service.js';
import { N8nTriggerDispatcherService } from '../services/n8n-trigger-dispatcher.service.js';
import { N8nWebhookService } from '../services/n8n-webhook.service.js';
import { signAccessToken } from '../utils/jwt.js';

class InMemoryTriggerSubRepository implements IN8nTriggerSubscriptionRepository {
  public subs: IN8nTriggerSubscriptionDocument[] = [];
  public async createSubscription(data: CreateN8nTriggerSubscriptionRecord) {
    const doc = new N8nTriggerSubscriptionModel({ ...data, triggerCount: 0, isDeleted: false });
    this.subs.push(doc);
    return doc;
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
  public deliveries: IWebhookDeliveryDocument[] = [];
  public async createDelivery(data: CreateWebhookDeliveryRecord) {
    const doc = new WebhookDeliveryModel({ ...data, isDeleted: false });
    this.deliveries.push(doc);
    return doc;
  }
  public async findByEventId(
    _w: string,
    _d: WebhookDeliveryDirection,
    _e: string,
  ) {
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

describe('Phase 68: n8n Workflow Template Library', () => {
  let app: express.Express;
  let auditLogRepo: InMemoryAuditLogRepository;
  let templateService: N8nTemplateService;
  let workspaceId: string;
  let ownerToken: string;
  let viewerToken: string;

  beforeEach(async () => {
    const workspaceRepo = new InMemoryWorkspaceRepository();
    auditLogRepo = new InMemoryAuditLogRepository();
    const auditService = new AuditService(auditLogRepo);
    templateService = new N8nTemplateService({ audit: auditService });

    const ws = await workspaceRepo.createWorkspace({
      name: 'Template Hub Workspace',
      slug: 'template-hub-ws',
      ownerId: 'owner-68',
      tier: SubscriptionTier.PRO,
      members: [
        { userId: 'owner-68', role: UserRole.OWNER, joinedAt: new Date() },
        { userId: 'viewer-68', role: UserRole.VIEWER, joinedAt: new Date() },
      ],
      quotaConfig: {
        dailyQuotaLimit: 10000,
        reservedUploadQuota: 1600,
        circuitBreakerPercent: 80,
      },
    });
    workspaceId = String(ws._id);

    const client = new N8nClientService();
    const webhooks = new N8nWebhookService({
      client,
      deliveryRepo: new InMemoryWebhookDeliveryRepository(),
      workspaceRepo,
      audit: auditService,
    });
    const dispatcher = new N8nTriggerDispatcherService({
      subRepo: new InMemoryTriggerSubRepository(),
      webhooks,
      audit: auditService,
    });

    const controller = new N8nController(
      client,
      auditService,
      webhooks,
      dispatcher,
      templateService,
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
      sub: 'owner-68',
      email: 'owner@ytstudio.local',
      role: UserRole.OWNER,
    });
    viewerToken = signAccessToken({
      sub: 'viewer-68',
      email: 'viewer@ytstudio.local',
      role: UserRole.VIEWER,
    });
  });

  it('maintains 1:1 parity with infra/n8n/templates JSON files and rejects excluded shell/fs nodes', () => {
    const templatesDir = path.resolve(process.cwd(), '../../infra/n8n/templates');
    const diskTemplatesDir = fs.existsSync(templatesDir)
      ? templatesDir
      : path.resolve(process.cwd(), 'infra/n8n/templates');

    const files = fs
      .readdirSync(diskTemplatesDir)
      .filter((f) => f.endsWith('.json'))
      .sort();

    const listed = templateService.listTemplates();
    expect(listed).toHaveLength(6);
    expect(files).toHaveLength(6);

    for (const tpl of listed) {
      const diskPath = path.join(diskTemplatesDir, `${tpl.templateId}.json`);
      expect(fs.existsSync(diskPath)).toBe(true);
      const rawJson = JSON.parse(fs.readFileSync(diskPath, 'utf8'));
      const validated = N8nWorkflowBlueprintSchema.parse(rawJson);
      expect(validated).toEqual(tpl.blueprint);
      for (const node of validated.nodes) {
        expect(EXCLUDED_N8N_NODE_TYPES).not.toContain(node.type);
      }
    }
  });

  it('lists, filters, and retrieves n8n workflow templates cleanly via API', async () => {
    const allRes = await request(app)
      .get('/api/v1/n8n/templates')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);
    expect(allRes.status).toBe(200);
    expect(allRes.body.data).toHaveLength(6);

    const modRes = await request(app)
      .get('/api/v1/n8n/templates?category=MODERATION&eventType=comment.flagged')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);
    expect(modRes.status).toBe(200);
    expect(modRes.body.data).toHaveLength(1);
    expect(modRes.body.data[0].templateId).toBe('slack-negative-comment-escalation');

    const singleRes = await request(app)
      .get('/api/v1/n8n/templates/auto-tweet-new-video')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);
    expect(singleRes.status).toBe(200);
    expect(singleRes.body.data.template.name).toBe('Auto-Tweet New Video with AI Summary');

    const missingRes = await request(app)
      .get('/api/v1/n8n/templates/does-not-exist')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);
    expect(missingRes.status).toBe(404);
  });

  it('validates parameters, instantiates workspace-scoped workflow JSON, and enforces RBAC', async () => {
    const viewerDenied = await request(app)
      .post('/api/v1/n8n/templates/discord-video-milestone-alert/instantiate')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        parameters: { discordWebhookUrl: 'https://discord.com/api/webhooks/123/abc' },
      });
    expect(viewerDenied.status).toBe(403);

    const missingParam = await request(app)
      .post('/api/v1/n8n/templates/discord-video-milestone-alert/instantiate')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({});
    expect(missingParam.status).toBe(400);
    expect(String(missingParam.body.error?.message)).toContain('discordWebhookUrl');

    const instantiated = await request(app)
      .post('/api/v1/n8n/templates/discord-video-milestone-alert/instantiate')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        customName: 'Production Channel Discord Launches',
        webhookPath: 'webhook/custom-discord-launch',
        parameters: {
          discordWebhookUrl: 'https://discord.com/api/webhooks/999/secret-hook',
        },
      });

    expect(instantiated.status).toBe(200);
    expect(instantiated.body.data.webhookPath).toBe('webhook/custom-discord-launch');
    expect(instantiated.body.data.workflowJson.name).toBe(
      'Production Channel Discord Launches',
    );
    const discordNode = instantiated.body.data.workflowJson.nodes.find(
      (n: { id: string }) => n.id === 'node-discord-send',
    );
    expect(discordNode.parameters.webhookUri).toBe(
      'https://discord.com/api/webhooks/999/secret-hook',
    );
    expect(discordNode.parameters.text).toContain(workspaceId);
    expect(
      auditLogRepo.entries.some(
        (e) => e.metadata?.['event'] === 'N8N_TEMPLATE_INSTANTIATED',
      ),
    ).toBe(true);
  });
});
