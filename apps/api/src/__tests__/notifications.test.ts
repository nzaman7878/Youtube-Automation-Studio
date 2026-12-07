import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import {
  RealtimeEventType,
  SubscriptionTier,
  UserRole,
  type ListNotificationsQueryInput,
  type RealtimeEventEnvelope,
} from '@yt-studio/shared';
import { AuditLogModel, type IAuditLogDocument } from '../models/audit-log.model.js';
import {
  NotificationModel,
  type INotificationDocument,
} from '../models/notification.model.js';
import { WorkspaceModel, type IWorkspaceDocument } from '../models/workspace.model.js';
import {
  type AuditLogPage,
  type CreateAuditLogRecord,
  type IAuditLogRepository,
} from '../repositories/audit-log.repository.js';
import { type PaginatedResult } from '../repositories/base.repository.js';
import {
  type CreateNotificationRecord,
  type INotificationRepository,
} from '../repositories/notification.repository.js';
import {
  type CreateWorkspaceRecord,
  type IWorkspaceRepository,
} from '../repositories/workspace.repository.js';
import { NotificationController } from '../controllers/notification.controller.js';
import { errorMiddleware } from '../middlewares/error.middleware.js';
import { requestIdMiddleware } from '../middlewares/request-id.middleware.js';
import { createRequireWorkspaceMember } from '../middlewares/workspace.middleware.js';
import { createNotificationRouter } from '../routes/notification.routes.js';
import { AuditService } from '../services/audit.service.js';
import { type IMailerService } from '../services/mailer.service.js';
import { NotificationService } from '../services/notification.service.js';
import { InMemoryRealtimeBus } from '../services/realtime-bus.js';
import { RealtimeService } from '../services/realtime.service.js';
import { signAccessToken } from '../utils/jwt.js';

class InMemoryNotificationRepository implements INotificationRepository {
  public items: INotificationDocument[] = [];

  public async createNotification(
    data: CreateNotificationRecord,
  ): Promise<INotificationDocument> {
    const doc = new NotificationModel({
      ...data,
      isDeleted: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    this.items.push(doc);
    return doc;
  }

  public async findByIdInWorkspace(
    workspaceId: string,
    notificationId: string,
  ): Promise<INotificationDocument | null> {
    return (
      this.items.find(
        (n) =>
          String(n._id) === notificationId &&
          n.workspaceId === workspaceId &&
          !n.isDeleted,
      ) ?? null
    );
  }

  public async listByWorkspace(
    workspaceId: string,
    query: Partial<ListNotificationsQueryInput> = {},
  ): Promise<PaginatedResult<INotificationDocument>> {
    const filtered = this.items.filter((item) => {
      if (item.workspaceId !== workspaceId || item.isDeleted) return false;
      if (query.category && item.category !== query.category) return false;
      if (query.severity && item.severity !== query.severity) return false;
      if (query.channelId && item.channelId !== query.channelId) return false;
      if (query.unreadOnly && item.isRead) return false;
      return true;
    });

    const page = query.page ?? 1;
    const limit = query.limit ?? 24;
    const start = (page - 1) * limit;
    return {
      data: filtered.slice(start, start + limit),
      total: filtered.length,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(filtered.length / limit)),
    };
  }

  public async markAsRead(
    workspaceId: string,
    notificationId: string,
  ): Promise<INotificationDocument | null> {
    const doc = await this.findByIdInWorkspace(workspaceId, notificationId);
    if (!doc) return null;
    doc.isRead = true;
    doc.readAt = new Date();
    return doc;
  }

  public async markAllAsRead(workspaceId: string): Promise<number> {
    let count = 0;
    for (const item of this.items) {
      if (item.workspaceId === workspaceId && !item.isDeleted && !item.isRead) {
        item.isRead = true;
        item.readAt = new Date();
        count += 1;
      }
    }
    return count;
  }

  public async softDeleteInWorkspace(
    workspaceId: string,
    notificationId: string,
  ): Promise<INotificationDocument | null> {
    const doc = await this.findByIdInWorkspace(workspaceId, notificationId);
    if (!doc) return null;
    doc.isDeleted = true;
    doc.deletedAt = new Date();
    return doc;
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

describe('Phase 88: In-App & Email Notifications API (/api/v1/notifications)', () => {
  let app: express.Express;
  let workspaceId: string;
  let otherWorkspaceId: string;
  let bus: InMemoryRealtimeBus;
  let sentEmails: Array<{ to: string; subject: string; category: string }>;
  let ownerToken: string;
  let viewerToken: string;
  let foreignToken: string;

  beforeEach(async () => {
    const workspaceRepo = new InMemoryWorkspaceRepository();
    const notificationRepo = new InMemoryNotificationRepository();
    const auditRepo = new InMemoryAuditLogRepository();
    bus = new InMemoryRealtimeBus();
    sentEmails = [];

    const mailer: IMailerService = {
      sendVerificationEmail: vi.fn(async () => undefined),
      sendPasswordResetEmail: vi.fn(async () => undefined),
      sendNotificationEmail: vi.fn(
        async (to: string, subject: string, _body: string, category: string) => {
          sentEmails.push({ to, subject, category });
        },
      ),
    };

    const ws = await workspaceRepo.createWorkspace({
      name: 'Notifications Studio',
      slug: 'notif-studio',
      ownerId: 'owner-88',
      tier: SubscriptionTier.PRO,
      members: [
        { userId: 'owner-88', role: UserRole.OWNER, joinedAt: new Date() },
        { userId: 'viewer-88', role: UserRole.VIEWER, joinedAt: new Date() },
      ],
      quotaConfig: {
        dailyQuotaLimit: 10000,
        reservedUploadQuota: 6000,
        circuitBreakerPercent: 85,
      },
    });
    workspaceId = String(ws._id);

    const otherWs = await workspaceRepo.createWorkspace({
      name: 'Foreign Studio 88',
      slug: 'foreign-88',
      ownerId: 'foreign-88',
      tier: SubscriptionTier.PRO,
      members: [{ userId: 'foreign-88', role: UserRole.OWNER, joinedAt: new Date() }],
      quotaConfig: {
        dailyQuotaLimit: 10000,
        reservedUploadQuota: 6000,
        circuitBreakerPercent: 85,
      },
    });
    otherWorkspaceId = String(otherWs._id);

    ownerToken = signAccessToken({
      sub: 'owner-88',
      email: 'owner88@studio.test',
      role: UserRole.OWNER,
    });
    viewerToken = signAccessToken({
      sub: 'viewer-88',
      email: 'viewer88@studio.test',
      role: UserRole.VIEWER,
    });
    foreignToken = signAccessToken({
      sub: 'foreign-88',
      email: 'foreign88@studio.test',
      role: UserRole.OWNER,
    });

    const service = new NotificationService({
      notificationRepo,
      mailer,
      realtime: new RealtimeService({ bus }),
      audit: new AuditService(auditRepo),
    });
    const controller = new NotificationController(service);

    app = express();
    app.use(requestIdMiddleware);
    app.use(express.json());
    app.use(
      '/api/v1/notifications',
      createNotificationRouter(
        controller,
        createRequireWorkspaceMember(workspaceRepo),
      ),
    );
    app.use(errorMiddleware);
  });

  it('configures delivery preferences, dispatches in-app SSE + email alerts, marks read/all-read, and deletes notifications', async () => {
    const realtimeEvents: RealtimeEventEnvelope[] = [];
    const unsubscribe = bus.subscribe(workspaceId, (ev) => {
      realtimeEvents.push(ev);
    });

    const prefsRes = await request(app)
      .put('/api/v1/notifications/preferences')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        inAppEnabled: true,
        emailEnabled: true,
        recipientEmail: 'alerts@creatorlab.dev',
        digestFrequency: 'INSTANT',
      });
    expect(prefsRes.status).toBe(200);
    expect(prefsRes.body.data.preferences.recipientEmail).toBe(
      'alerts@creatorlab.dev',
    );

    const createEmailAlert = await request(app)
      .post('/api/v1/notifications')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        channelId: 'ch-demo-1',
        category: 'QUOTA_ALERT',
        severity: 'CRITICAL',
        title: 'Quota Circuit Breaker Tripped',
        message: 'General quota reached 85% PST budget.',
        deliverEmail: true,
      });

    expect(createEmailAlert.status).toBe(201);
    expect(createEmailAlert.body.data.emailDispatched).toBe(true);
    expect(sentEmails).toEqual([
      {
        to: 'alerts@creatorlab.dev',
        subject: 'Quota Circuit Breaker Tripped',
        category: 'QUOTA_ALERT',
      },
    ]);
    const n1Id = createEmailAlert.body.data.notification.id as string;

    expect(
      realtimeEvents.some((e) => e.type === RealtimeEventType.NOTIFICATION_CREATED),
    ).toBe(true);
    unsubscribe();

    const createSecond = await request(app)
      .post('/api/v1/notifications')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        category: 'PUBLISH',
        severity: 'SUCCESS',
        title: 'Video Published',
        message: 'Video went live.',
        deliverEmail: false,
      });
    expect(createSecond.status).toBe(201);
    const n2Id = createSecond.body.data.notification.id as string;

    const listRes = await request(app)
      .get('/api/v1/notifications')
      .query({ unreadOnly: true })
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data.summary.unreadCount).toBe(2);
    expect(listRes.body.data.summary.emailDispatchedCount).toBe(1);
    expect(listRes.body.data.summary.criticalCount).toBe(1);

    const markOneRes = await request(app)
      .patch(`/api/v1/notifications/${n1Id}/read`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);
    expect(markOneRes.status).toBe(200);
    expect(markOneRes.body.data.notification.isRead).toBe(true);

    const markAllRes = await request(app)
      .post('/api/v1/notifications/read-all')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);
    expect(markAllRes.status).toBe(200);
    expect(markAllRes.body.data.updatedCount).toBe(1);

    const deleteRes = await request(app)
      .delete(`/api/v1/notifications/${n2Id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId);
    expect(deleteRes.status).toBe(200);
    expect(deleteRes.body.data.deleted).toBe(true);
  });

  it('enforces VIEWER read/mark-read RBAC vs workspace-admin mutations and tenant isolation', async () => {
    const created = await request(app)
      .post('/api/v1/notifications')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        category: 'SYSTEM',
        severity: 'INFO',
        title: 'System Notice',
        message: 'Ready.',
      });
    const notifId = created.body.data.notification.id as string;

    const viewerCreate = await request(app)
      .post('/api/v1/notifications')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        category: 'SYSTEM',
        severity: 'INFO',
        title: 'Blocked',
        message: 'Blocked',
      });
    expect(viewerCreate.status).toBe(403);

    const viewerPrefs = await request(app)
      .put('/api/v1/notifications/preferences')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({ emailEnabled: false });
    expect(viewerPrefs.status).toBe(403);

    const foreignMark = await request(app)
      .patch(`/api/v1/notifications/${notifId}/read`)
      .set('Authorization', `Bearer ${foreignToken}`)
      .set('x-workspace-id', otherWorkspaceId);
    expect(foreignMark.status).toBe(404);
  });
});
