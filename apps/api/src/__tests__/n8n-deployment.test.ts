import { beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import { SubscriptionTier, UserRole } from '@yt-studio/shared';
import { AuditLogModel, type IAuditLogDocument } from '../models/audit-log.model.js';
import { WorkspaceModel, type IWorkspaceDocument } from '../models/workspace.model.js';
import {
  type AuditLogPage,
  type CreateAuditLogRecord,
  type IAuditLogRepository,
} from '../repositories/audit-log.repository.js';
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
import { N8nClientService, normalizeN8nBaseUrl } from '../services/n8n-client.service.js';
import { signAccessToken } from '../utils/jwt.js';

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

describe('Phase 65: n8n deployment & auth hardening', () => {
  let app: express.Express;
  let auditLogRepo: InMemoryAuditLogRepository;
  let workspaceId: string;
  let ownerToken: string;
  let viewerToken: string;
  let probeHandler: (url: string, init?: globalThis.RequestInit) => Promise<{
    ok: boolean;
    status: number;
    body: string;
  }>;
  let capturedHeaders: Record<string, string> | undefined;

  beforeEach(async () => {
    const workspaceRepo = new InMemoryWorkspaceRepository();
    auditLogRepo = new InMemoryAuditLogRepository();
    capturedHeaders = undefined;

    probeHandler = async (url, init) => {
      capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
      if (url.endsWith('/healthz')) {
        return { ok: true, status: 200, body: '{"status":"ok"}' };
      }
      return { ok: true, status: 200, body: '{"data":[]}' };
    };

    const ws = await workspaceRepo.createWorkspace({
      name: 'n8n Hardened Workspace',
      slug: 'n8n-hardened-ws',
      ownerId: 'owner-65',
      tier: SubscriptionTier.PRO,
      members: [
        { userId: 'owner-65', role: UserRole.OWNER, joinedAt: new Date() },
        { userId: 'viewer-65', role: UserRole.VIEWER, joinedAt: new Date() },
      ],
      quotaConfig: {
        dailyQuotaLimit: 10000,
        reservedUploadQuota: 1600,
        circuitBreakerPercent: 80,
      },
    });
    workspaceId = String(ws._id);

    const client = new N8nClientService({
      apiBaseUrl: 'http://n8n.internal:5678/',
      webhookUrl: 'https://n8n.example.com/webhook/',
      apiKey: 'prod_n8n_super_secret_api_key_65',
      webhookSecret: 'prod_n8n_webhook_hmac_secret_min_32_ch',
      encryptionKey: 'prod_n8n_encryption_key_min_32_chars_key',
      basicAuthActive: true,
      basicAuthPassword: 'hardened_basic_password',
      fetchImpl: async (input, init) => {
        const res = await probeHandler(String(input), init);
        return new Response(res.body, { status: res.status });
      },
    });

    const controller = new N8nController(client, new AuditService(auditLogRepo));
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
      sub: 'owner-65',
      email: 'owner@ytstudio.local',
      role: UserRole.OWNER,
    });
    viewerToken = signAccessToken({
      sub: 'viewer-65',
      email: 'viewer@ytstudio.local',
      role: UserRole.VIEWER,
    });
  });

  it('rejects embedded credentials or non-HTTP URLs and prevents cross-host SSRF paths', async () => {
    expect(() => normalizeN8nBaseUrl('http://admin:secret@localhost:5678')).toThrow(
      'must not embed basic-auth credentials',
    );
    expect(() => normalizeN8nBaseUrl('ftp://localhost:5678')).toThrow(
      'must use http:// or https://',
    );

    const client = new N8nClientService({
      apiBaseUrl: 'http://localhost:5678',
      apiKey: 'n8n_internal_api_key_placeholder',
    });
    expect(client.isConfigured()).toBe(false);
    expect(client.getSecurityPosture().authModes.usingDevDefaults).toBe(true);

    await expect(client.request('https://evil.example.com/steal')).rejects.toThrow(
      'relative API path starting with /',
    );
    await expect(client.request('//evil.example.com/steal')).rejects.toThrow(
      'relative API path starting with /',
    );
  });

  it('returns redacted auth posture on /status and verifies API key health without exposing secrets', async () => {
    const statusRes = await request(app)
      .get('/api/v1/n8n/status')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);

    expect(statusRes.status).toBe(200);
    expect(statusRes.body.data.posture.configured).toBe(true);
    expect(statusRes.body.data.posture.authModes.usingDevDefaults).toBe(false);
    expect(JSON.stringify(statusRes.body)).not.toContain('prod_n8n_super_secret_api_key_65');
    expect(JSON.stringify(statusRes.body)).not.toContain('hardened_basic_password');

    const healthRes = await request(app)
      .get('/api/v1/n8n/health')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId);

    expect(healthRes.status).toBe(200);
    expect(healthRes.body.data.health.status).toBe('healthy');
    expect(healthRes.body.data.health.livenessOk).toBe(true);
    expect(healthRes.body.data.health.apiKeyVerified).toBe(true);
    expect(capturedHeaders?.['X-N8N-API-KEY']).toBe('prod_n8n_super_secret_api_key_65');
    expect(
      auditLogRepo.entries.some((e) => e.metadata?.['event'] === 'N8N_HEALTH_PROBED'),
    ).toBe(true);
  });

  it('reports unauthorized when n8n rejects X-N8N-API-KEY and enforces RBAC on /health', async () => {
    probeHandler = async (url) => {
      if (url.endsWith('/healthz')) {
        return { ok: true, status: 200, body: '{"status":"ok"}' };
      }
      return { ok: false, status: 401, body: '{"message":"Unauthorized"}' };
    };

    const viewerForbidden = await request(app)
      .get('/api/v1/n8n/health')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);
    expect(viewerForbidden.status).toBe(403);

    const unauthorizedHealth = await request(app)
      .get('/api/v1/n8n/health')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId);
    expect(unauthorizedHealth.status).toBe(200);
    expect(unauthorizedHealth.body.data.health.status).toBe('unauthorized');
    expect(unauthorizedHealth.body.data.health.apiKeyVerified).toBe(false);

    const unauth = await request(app).get('/api/v1/n8n/status');
    expect(unauth.status).toBe(401);
  });
});
