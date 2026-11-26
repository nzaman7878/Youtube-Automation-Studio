import { describe, it, expect, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import { AuditAction, AuditTarget, UserRole, UserStatus } from '@yt-studio/shared';
import { AuditLogModel, type IAuditLogDocument } from '../models/audit-log.model.js';
import {
  type AuditLogFilter,
  type AuditLogPage,
  type CreateAuditLogRecord,
  type IAuditLogRepository,
} from '../repositories/audit-log.repository.js';
import { AuditService, sanitizeAuditPayload } from '../services/audit.service.js';
import { AuditController } from '../controllers/audit.controller.js';
import { WorkspaceModel, type IWorkspaceDocument } from '../models/workspace.model.js';
import {
  WorkspaceInvitationModel,
  type IWorkspaceInvitationDocument,
  type InvitationStatus,
} from '../models/workspace-invitation.model.js';
import { UserModel, type IUserDocument } from '../models/user.model.js';
import {
  type CreateWorkspaceRecord,
  type IWorkspaceRepository,
} from '../repositories/workspace.repository.js';
import {
  type CreateWorkspaceInvitationRecord,
  type IWorkspaceInvitationRepository,
} from '../repositories/workspace-invitation.repository.js';
import { type CreateUserRecord, type IUserRepository } from '../repositories/user.repository.js';
import { type IMailerService } from '../services/mailer.service.js';
import { WorkspaceService } from '../services/workspace.service.js';
import { WorkspaceController } from '../controllers/workspace.controller.js';
import { createWorkspaceRouter } from '../routes/workspace.routes.js';
import { createRequireWorkspaceMember } from '../middlewares/workspace.middleware.js';
import { signAccessToken } from '../utils/jwt.js';
import { requestIdMiddleware } from '../middlewares/request-id.middleware.js';
import { errorMiddleware } from '../middlewares/error.middleware.js';

class InMemoryAuditLogRepository implements IAuditLogRepository {
  public logs: IAuditLogDocument[] = [];

  public async createEntry(data: CreateAuditLogRecord): Promise<IAuditLogDocument> {
    const doc = new AuditLogModel({
      ...data,
      createdAt: new Date(Date.now() + this.logs.length),
    });
    this.logs.push(doc);
    return doc;
  }

  public async findById(id: string): Promise<IAuditLogDocument | null> {
    return this.logs.find((log) => String(log._id) === id) ?? null;
  }

  public async findManyByWorkspace(
    workspaceId: string,
    filter: AuditLogFilter = {},
  ): Promise<AuditLogPage> {
    const page = Math.max(1, filter.page ?? 1);
    const limit = Math.max(1, Math.min(100, filter.limit ?? 20));
    const filtered = this.logs
      .filter((log) => {
        if (log.workspaceId !== workspaceId) return false;
        if (filter.action && log.action !== filter.action) return false;
        if (filter.targetType && log.targetType !== filter.targetType) return false;
        if (filter.targetId && log.targetId !== filter.targetId) return false;
        if (filter.userId && log.userId !== filter.userId) return false;
        if (filter.from && log.createdAt < filter.from) return false;
        if (filter.to && log.createdAt > filter.to) return false;
        return true;
      })
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

    const start = (page - 1) * limit;
    return {
      data: filtered.slice(start, start + limit),
      total: filtered.length,
      page,
      limit,
      totalPages: Math.ceil(filtered.length / limit),
    };
  }
}

class InMemoryWorkspaceRepository implements IWorkspaceRepository {
  public workspaces: IWorkspaceDocument[] = [];

  public async findById(id: string): Promise<IWorkspaceDocument | null> {
    return this.workspaces.find((w) => String(w._id) === id && !w.isDeleted) ?? null;
  }
  public async findBySlug(slug: string): Promise<IWorkspaceDocument | null> {
    const normalized = slug.toLowerCase().trim();
    return this.workspaces.find((w) => w.slug === normalized && !w.isDeleted) ?? null;
  }
  public async existsBySlug(slug: string): Promise<boolean> {
    return (await this.findBySlug(slug)) !== null;
  }
  public async findAllForUser(userId: string): Promise<IWorkspaceDocument[]> {
    return this.workspaces.filter((w) => !w.isDeleted && w.members.some((m) => m.userId === userId));
  }
  public async createWorkspace(data: CreateWorkspaceRecord): Promise<IWorkspaceDocument> {
    const doc = new WorkspaceModel(data);
    this.workspaces.push(doc);
    return doc;
  }
  public async updateWorkspace(
    id: string,
    patch: { name?: string; tier?: IWorkspaceDocument['tier'] },
  ): Promise<IWorkspaceDocument | null> {
    const ws = await this.findById(id);
    if (!ws) return null;
    if (patch.name !== undefined) ws.name = patch.name;
    if (patch.tier !== undefined) ws.tier = patch.tier;
    return ws;
  }
  public async addMember(
    workspaceId: string,
    member: IWorkspaceDocument['members'][number],
  ): Promise<IWorkspaceDocument | null> {
    const ws = await this.findById(workspaceId);
    if (!ws) return null;
    ws.members.push(member);
    return ws;
  }
  public async updateMemberRole(
    workspaceId: string,
    userId: string,
    role: UserRole,
  ): Promise<IWorkspaceDocument | null> {
    const ws = await this.findById(workspaceId);
    if (!ws) return null;
    const member = ws.members.find((m) => m.userId === userId);
    if (!member) return null;
    member.role = role;
    return ws;
  }
  public async removeMember(workspaceId: string, userId: string): Promise<IWorkspaceDocument | null> {
    const ws = await this.findById(workspaceId);
    if (!ws) return null;
    ws.members = ws.members.filter((m) => m.userId !== userId);
    return ws;
  }
  public async softDeleteWorkspace(id: string): Promise<boolean> {
    const ws = await this.findById(id);
    if (!ws) return false;
    ws.isDeleted = true;
    return true;
  }
}

class InMemoryInvitationRepository implements IWorkspaceInvitationRepository {
  public invitations: IWorkspaceInvitationDocument[] = [];
  public async createInvitation(data: CreateWorkspaceInvitationRecord): Promise<IWorkspaceInvitationDocument> {
    const doc = new WorkspaceInvitationModel(data);
    this.invitations.push(doc);
    return doc;
  }
  public async findById(id: string): Promise<IWorkspaceInvitationDocument | null> {
    return this.invitations.find((inv) => String(inv._id) === id) ?? null;
  }
  public async findByTokenHash(tokenHash: string): Promise<IWorkspaceInvitationDocument | null> {
    return this.invitations.find((inv) => inv.tokenHash === tokenHash) ?? null;
  }
  public async findPendingByEmail(
    workspaceId: string,
    email: string,
  ): Promise<IWorkspaceInvitationDocument | null> {
    return (
      this.invitations.find(
        (inv) => inv.workspaceId === workspaceId && inv.email === email && inv.status === 'PENDING',
      ) ?? null
    );
  }
  public async listPendingForWorkspace(workspaceId: string): Promise<IWorkspaceInvitationDocument[]> {
    return this.invitations.filter(
      (inv) => inv.workspaceId === workspaceId && inv.status === 'PENDING',
    );
  }
  public async markStatus(id: string, status: InvitationStatus): Promise<void> {
    const inv = await this.findById(id);
    if (inv) inv.status = status;
  }
}

class InMemoryUserRepository implements IUserRepository {
  public users: IUserDocument[] = [];
  public async findById(id: string): Promise<IUserDocument | null> {
    return this.users.find((u) => String(u._id) === id && !u.isDeleted) ?? null;
  }
  public async findByEmail(email: string): Promise<IUserDocument | null> {
    return this.users.find((u) => u.email === email.toLowerCase().trim() && !u.isDeleted) ?? null;
  }
  public async existsByEmail(email: string): Promise<boolean> {
    return (await this.findByEmail(email)) !== null;
  }
  public async createUser(data: CreateUserRecord): Promise<IUserDocument> {
    const doc = new UserModel(data);
    this.users.push(doc);
    return doc;
  }
  public async updateLastLogin(): Promise<void> {}
  public async markEmailVerified(): Promise<IUserDocument | null> {
    return null;
  }
  public async updatePasswordHash(): Promise<void> {}
}

const noopMailer: IMailerService = {
  sendVerificationEmail: async () => {},
  sendPasswordResetEmail: async () => {},
  sendWorkspaceInvitationEmail: async () => {},
};

describe('Phase 25: Immutable Audit Log System', () => {
  let auditRepo: InMemoryAuditLogRepository;
  let auditService: AuditService;

  beforeEach(() => {
    auditRepo = new InMemoryAuditLogRepository();
    auditService = new AuditService(auditRepo);
  });

  it('recursively redacts secret/credential fields from state diffs and metadata before storage', async () => {
    const sanitized = sanitizeAuditPayload({
      name: 'Studio Alpha',
      password: 'PlainPassword123',
      nested: {
        refreshToken: 'secret-refresh',
        apiKey: 'secret-api-key',
        safeField: 'visible',
      },
      tokens: [{ ciphertext: 'aabbcc', iv: '1122334455667788', label: 'oauth' }],
    });

    expect(sanitized).toEqual({
      name: 'Studio Alpha',
      password: '[REDACTED]',
      nested: {
        refreshToken: '[REDACTED]',
        apiKey: '[REDACTED]',
        safeField: 'visible',
      },
      tokens: [{ ciphertext: '[REDACTED]', iv: '[REDACTED]', label: 'oauth' }],
    });

    const recorded = await auditService.record({
      workspaceId: 'ws-1',
      userId: 'usr-1',
      action: AuditAction.CONNECT,
      targetType: AuditTarget.CHANNEL,
      targetId: 'UC1234567890123456789012',
      newState: {
        accessToken: 'raw-oauth-access-token',
        channelTitle: 'Tech Weekly',
      },
    });

    expect((recorded['newState'] as Record<string, unknown>)['accessToken']).toBe('[REDACTED]');
    expect((recorded['newState'] as Record<string, unknown>)['channelTitle']).toBe('Tech Weekly');
  });

  it('blocks mutating or deleting persisted AuditLogModel documents (append-only enforcement)', async () => {
    await expect(
      AuditLogModel.updateOne({ targetId: 'x' }, { $set: { targetId: 'y' } }).exec(),
    ).rejects.toThrowError(/immutable and append-only/i);

    await expect(
      AuditLogModel.deleteOne({ targetId: 'x' }).exec(),
    ).rejects.toThrowError(/immutable and append-only/i);
  });

  it('records workspace CREATE/UPDATE/DELETE audit entries, filters via GET /:workspaceId/audit-logs, and isolates non-members', async () => {
    const wsRepo = new InMemoryWorkspaceRepository();
    const invRepo = new InMemoryInvitationRepository();
    const userRepo = new InMemoryUserRepository();

    const owner = await userRepo.createUser({
      email: 'audit-owner@ytstudio.dev',
      name: 'Audit Owner',
      passwordHash: 'hash',
      role: UserRole.OWNER,
      status: UserStatus.ACTIVE,
      emailVerified: true,
      profile: { timezone: 'UTC' },
    });
    const outsider = await userRepo.createUser({
      email: 'audit-outsider@ytstudio.dev',
      name: 'Audit Outsider',
      passwordHash: 'hash',
      role: UserRole.VIEWER,
      status: UserStatus.ACTIVE,
      emailVerified: true,
      profile: { timezone: 'UTC' },
    });

    const wsService = new WorkspaceService(wsRepo, invRepo, userRepo, noopMailer, auditService);
    const app = express();
    app.use(express.json());
    app.use(requestIdMiddleware);
    app.use(
      '/api/v1/workspaces',
      createWorkspaceRouter(
        new WorkspaceController(wsService),
        createRequireWorkspaceMember(wsRepo),
        new AuditController(auditService),
      ),
    );
    app.use(errorMiddleware);

    const ownerToken = signAccessToken({
      sub: String(owner._id),
      email: owner.email,
      role: UserRole.OWNER,
    });
    const outsiderToken = signAccessToken({
      sub: String(outsider._id),
      email: outsider.email,
      role: UserRole.VIEWER,
    });

    const createRes = await request(app)
      .post('/api/v1/workspaces')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Audit Media', slug: 'audit-media' });
    expect(createRes.status).toBe(201);
    const workspaceId = createRes.body.data.workspace.id as string;

    const patchRes = await request(app)
      .patch(`/api/v1/workspaces/${workspaceId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Audit Media v2' });
    expect(patchRes.status).toBe(200);

    // Owner fetches all audit logs
    const logsRes = await request(app)
      .get(`/api/v1/workspaces/${workspaceId}/audit-logs`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(logsRes.status).toBe(200);
    expect(logsRes.body.data.pagination.total).toBe(2);
    expect(logsRes.body.data.items[0].action).toBe(AuditAction.UPDATE);
    expect(logsRes.body.data.items[0].previousState).toEqual({
      name: 'Audit Media',
      tier: 'STARTER',
    });
    expect(logsRes.body.data.items[0].newState).toEqual({
      name: 'Audit Media v2',
      tier: 'STARTER',
    });
    expect(logsRes.body.data.items[1].action).toBe(AuditAction.CREATE);

    // Filtered query by action=UPDATE returns only 1 entry
    const filteredRes = await request(app)
      .get(`/api/v1/workspaces/${workspaceId}/audit-logs?action=UPDATE&limit=5`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(filteredRes.status).toBe(200);
    expect(filteredRes.body.data.items).toHaveLength(1);
    expect(filteredRes.body.data.items[0].action).toBe(AuditAction.UPDATE);

    // Non-member cannot read workspace audit logs (403)
    const blockedRes = await request(app)
      .get(`/api/v1/workspaces/${workspaceId}/audit-logs`)
      .set('Authorization', `Bearer ${outsiderToken}`);
    expect(blockedRes.status).toBe(403);
  });
});
