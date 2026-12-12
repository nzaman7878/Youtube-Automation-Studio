import { beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import {
  PrivacyStatus,
  SubscriptionTier,
  UserRole,
  type UpdateWorkspaceInput,
} from '@yt-studio/shared';
import { ApiKeyModel, type IApiKeyDocument } from '../models/api-key.model.js';
import { AuditLogModel, type IAuditLogDocument } from '../models/audit-log.model.js';
import { WorkspaceModel, type IWorkspaceDocument } from '../models/workspace.model.js';
import {
  type CreateApiKeyRecord,
  type IApiKeyRepository,
} from '../repositories/api-key.repository.js';
import {
  type AuditLogPage,
  type CreateAuditLogRecord,
  type IAuditLogRepository,
} from '../repositories/audit-log.repository.js';
import {
  type CreateWorkspaceRecord,
  type IWorkspaceRepository,
} from '../repositories/workspace.repository.js';
import { SettingsController } from '../controllers/settings.controller.js';
import { errorMiddleware } from '../middlewares/error.middleware.js';
import { requestIdMiddleware } from '../middlewares/request-id.middleware.js';
import { createRequireWorkspaceMember } from '../middlewares/workspace.middleware.js';
import { createSettingsRouter } from '../routes/settings.routes.js';
import { AuditService } from '../services/audit.service.js';
import { SettingsService } from '../services/settings.service.js';
import { TokenEncryptionService } from '../services/token-encryption.service.js';
import { signAccessToken } from '../utils/jwt.js';

class InMemoryApiKeyRepository implements IApiKeyRepository {
  public keys: IApiKeyDocument[] = [];

  public async createKey(data: CreateApiKeyRecord): Promise<IApiKeyDocument> {
    const doc = new ApiKeyModel({
      ...data,
      isDeleted: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    this.keys.push(doc);
    return doc;
  }

  public async findByIdInWorkspace(
    workspaceId: string,
    keyId: string,
  ): Promise<IApiKeyDocument | null> {
    return (
      this.keys.find(
        (k) =>
          String(k._id) === keyId &&
          k.workspaceId === workspaceId &&
          !k.isDeleted,
      ) ?? null
    );
  }

  public async listByWorkspace(workspaceId: string): Promise<IApiKeyDocument[]> {
    return this.keys.filter((k) => k.workspaceId === workspaceId && !k.isDeleted);
  }

  public async revokeInWorkspace(
    workspaceId: string,
    keyId: string,
  ): Promise<IApiKeyDocument | null> {
    const doc = await this.findByIdInWorkspace(workspaceId, keyId);
    if (!doc || doc.revokedAt) return null;
    doc.revokedAt = new Date();
    return doc;
  }

  public async findActiveByHash(keyHash: string): Promise<IApiKeyDocument | null> {
    return (
      this.keys.find(
        (k) => k.keyHash === keyHash && !k.isDeleted && !k.revokedAt,
      ) ?? null
    );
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
  public async updateWorkspace(id: string, update: UpdateWorkspaceInput) {
    const doc = await this.findById(id);
    if (!doc) return null;
    if (update.name !== undefined) doc.name = update.name;
    if (update.quotaConfig !== undefined) doc.quotaConfig = update.quotaConfig;
    return doc;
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

describe('Phase 89: Workspace Settings, API Keys & Preferences API (/api/v1/settings)', () => {
  let app: express.Express;
  let workspaceId: string;
  let otherWorkspaceId: string;
  let apiKeyRepo: InMemoryApiKeyRepository;
  let ownerToken: string;
  let viewerToken: string;
  let foreignToken: string;

  beforeEach(async () => {
    const workspaceRepo = new InMemoryWorkspaceRepository();
    apiKeyRepo = new InMemoryApiKeyRepository();
    const auditRepo = new InMemoryAuditLogRepository();

    const ws = await workspaceRepo.createWorkspace({
      name: 'Settings Studio',
      slug: 'settings-studio',
      ownerId: 'owner-89',
      tier: SubscriptionTier.PRO,
      members: [
        { userId: 'owner-89', role: UserRole.OWNER, joinedAt: new Date() },
        { userId: 'viewer-89', role: UserRole.VIEWER, joinedAt: new Date() },
      ],
      quotaConfig: {
        dailyQuotaLimit: 10000,
        reservedUploadQuota: 6000,
        circuitBreakerPercent: 85,
      },
    });
    workspaceId = String(ws._id);

    const otherWs = await workspaceRepo.createWorkspace({
      name: 'Foreign Studio 89',
      slug: 'foreign-89',
      ownerId: 'foreign-89',
      tier: SubscriptionTier.PRO,
      members: [{ userId: 'foreign-89', role: UserRole.OWNER, joinedAt: new Date() }],
      quotaConfig: {
        dailyQuotaLimit: 10000,
        reservedUploadQuota: 6000,
        circuitBreakerPercent: 85,
      },
    });
    otherWorkspaceId = String(otherWs._id);

    ownerToken = signAccessToken({
      sub: 'owner-89',
      email: 'owner89@studio.test',
      role: UserRole.OWNER,
    });
    viewerToken = signAccessToken({
      sub: 'viewer-89',
      email: 'viewer89@studio.test',
      role: UserRole.VIEWER,
    });
    foreignToken = signAccessToken({
      sub: 'foreign-89',
      email: 'foreign89@studio.test',
      role: UserRole.OWNER,
    });

    const encryption = new TokenEncryptionService(
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    );
    const service = new SettingsService({
      workspaceRepo,
      apiKeyRepo,
      encryption,
      audit: new AuditService(auditRepo),
    });
    const controller = new SettingsController(service);

    app = express();
    app.use(requestIdMiddleware);
    app.use(express.json());
    app.use(
      '/api/v1/settings',
      createSettingsRouter(controller, createRequireWorkspaceMember(workspaceRepo)),
    );
    app.use(errorMiddleware);
  });

  it('updates workspace quota/preferences, creates hashed API keys with one-time reveal, and encrypts provider secrets without leaking plaintext', async () => {
    const patchRes = await request(app)
      .patch('/api/v1/settings')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        workspaceName: 'Creator Lab Enterprise',
        quotaConfig: {
          dailyQuotaLimit: 20000,
          reservedUploadQuota: 10000,
          circuitBreakerPercent: 90,
        },
        preferences: {
          defaultPrivacyStatus: PrivacyStatus.UNLISTED,
          timezone: 'America/New_York',
          autoGenerateCaptions: false,
        },
      });

    expect(patchRes.status).toBe(200);
    expect(patchRes.body.data.workspace.name).toBe('Creator Lab Enterprise');
    expect(patchRes.body.data.workspace.quotaConfig.dailyQuotaLimit).toBe(20000);
    expect(patchRes.body.data.preferences.defaultPrivacyStatus).toBe(
      PrivacyStatus.UNLISTED,
    );
    expect(patchRes.body.data.preferences.autoGenerateCaptions).toBe(false);

    // Block reservedUploadQuota > dailyQuotaLimit
    const badQuotaRes = await request(app)
      .patch('/api/v1/settings')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        quotaConfig: {
          dailyQuotaLimit: 5000,
          reservedUploadQuota: 7000,
        },
      });
    expect(badQuotaRes.status).toBe(400);

    // Create & revoke API key (hashed stored, never exposed)
    const createKeyRes = await request(app)
      .post('/api/v1/settings/api-keys')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        name: 'n8n Worker Key',
        scopes: ['videos:read', 'webhooks:trigger'],
        expiresInDays: 90,
      });

    expect(createKeyRes.status).toBe(201);
    const plaintextKey = createKeyRes.body.data.plaintextKeyOnce as string;
    const keyId = createKeyRes.body.data.apiKey.id as string;
    expect(plaintextKey).toMatch(/^ytk_live_/);
    expect(createKeyRes.body.data.apiKey.keyHash).toBeUndefined();
    expect(apiKeyRepo.keys[0]?.keyHash).toHaveLength(64);

    // Upsert encrypted provider secret -> response only shows maskedHint
    const putSecretRes = await request(app)
      .put('/api/v1/settings/provider-secrets')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        provider: 'OPENAI',
        label: 'Primary Key',
        secretValue: 'sk-proj-supersecret-9876',
      });

    expect(putSecretRes.status).toBe(200);
    expect(putSecretRes.body.data.providerSecret.maskedHint).toBe('••••9876');

    const getRes = await request(app)
      .get('/api/v1/settings')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);

    expect(getRes.status).toBe(200);
    expect(getRes.body.data.apiKeys).toHaveLength(1);
    expect(getRes.body.data.apiKeys[0].keyHash).toBeUndefined();
    expect(JSON.stringify(getRes.body)).not.toContain('sk-proj-supersecret-9876');

    const revokeRes = await request(app)
      .delete(`/api/v1/settings/api-keys/${keyId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId);
    expect(revokeRes.status).toBe(200);
    expect(revokeRes.body.data.revoked).toBe(true);

    const removeSecRes = await request(app)
      .delete('/api/v1/settings/provider-secrets/OPENAI')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId);
    expect(removeSecRes.status).toBe(200);
    expect(removeSecRes.body.data.deleted).toBe(true);
  });

  it('enforces VIEWER read-only RBAC (403) and workspace tenant isolation', async () => {
    const viewerUpdate = await request(app)
      .patch('/api/v1/settings')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({ workspaceName: 'Hacked Name' });
    expect(viewerUpdate.status).toBe(403);

    const viewerKey = await request(app)
      .post('/api/v1/settings/api-keys')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({ name: 'Forbidden', scopes: ['videos:read'] });
    expect(viewerKey.status).toBe(403);

    const createRes = await request(app)
      .post('/api/v1/settings/api-keys')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({ name: 'Tenant Key', scopes: ['videos:read'] });
    const keyId = createRes.body.data.apiKey.id as string;

    const foreignRevoke = await request(app)
      .delete(`/api/v1/settings/api-keys/${keyId}`)
      .set('Authorization', `Bearer ${foreignToken}`)
      .set('x-workspace-id', otherWorkspaceId);
    expect(foreignRevoke.status).toBe(404);
  });
});
