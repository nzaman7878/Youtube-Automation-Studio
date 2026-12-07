import { beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import {
  SubscriptionTier,
  UserRole,
  type ListCompetitorsQueryInput,
} from '@yt-studio/shared';
import { AuditLogModel, type IAuditLogDocument } from '../models/audit-log.model.js';
import { ChannelModel, type IChannelDocument } from '../models/channel.model.js';
import {
  CompetitorModel,
  type ICompetitorDocument,
} from '../models/competitor.model.js';
import { WorkspaceModel, type IWorkspaceDocument } from '../models/workspace.model.js';
import {
  type AuditLogPage,
  type CreateAuditLogRecord,
  type IAuditLogRepository,
} from '../repositories/audit-log.repository.js';
import { type PaginatedResult } from '../repositories/base.repository.js';
import {
  type ChannelSettingsPatch,
  type ChannelSyncStatePatch,
  type IChannelRepository,
  type UpsertConnectedChannelRecord,
} from '../repositories/channel.repository.js';
import {
  type ICompetitorRepository,
  type UpsertCompetitorRecord,
} from '../repositories/competitor.repository.js';
import {
  type CreateWorkspaceRecord,
  type IWorkspaceRepository,
} from '../repositories/workspace.repository.js';
import { CompetitorController } from '../controllers/competitor.controller.js';
import { errorMiddleware } from '../middlewares/error.middleware.js';
import { requestIdMiddleware } from '../middlewares/request-id.middleware.js';
import { createRequireWorkspaceMember } from '../middlewares/workspace.middleware.js';
import { createCompetitorRouter } from '../routes/competitor.routes.js';
import { AuditService } from '../services/audit.service.js';
import { CompetitorService } from '../services/competitor.service.js';
import { signAccessToken } from '../utils/jwt.js';

class InMemoryCompetitorRepository implements ICompetitorRepository {
  public competitors: ICompetitorDocument[] = [];

  public async upsertCompetitor(
    data: UpsertCompetitorRecord,
  ): Promise<ICompetitorDocument> {
    const existing = this.competitors.find(
      (c) =>
        c.workspaceId === data.workspaceId &&
        c.youtubeChannelId === data.youtubeChannelId &&
        !c.isDeleted,
    );
    if (existing) {
      existing.title = data.title;
      existing.subscriberCount = data.subscriberCount;
      existing.totalViews = data.totalViews;
      existing.videoCount = data.videoCount;
      existing.avgViewsPerVideo = data.avgViewsPerVideo;
      existing.uploadCadencePerWeek = data.uploadCadencePerWeek;
      existing.recentVideos = data.recentVideos;
      existing.lastSyncedAt = data.lastSyncedAt;
      return existing;
    }

    const doc = new CompetitorModel({
      ...data,
      isDeleted: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    this.competitors.push(doc);
    return doc;
  }

  public async findByIdInWorkspace(
    workspaceId: string,
    competitorId: string,
  ): Promise<ICompetitorDocument | null> {
    return (
      this.competitors.find(
        (c) =>
          String(c._id) === competitorId &&
          c.workspaceId === workspaceId &&
          !c.isDeleted,
      ) ?? null
    );
  }

  public async listByWorkspace(
    workspaceId: string,
    query: Partial<ListCompetitorsQueryInput> = {},
  ): Promise<PaginatedResult<ICompetitorDocument>> {
    const filtered = this.competitors.filter((item) => {
      if (item.workspaceId !== workspaceId || item.isDeleted) return false;
      if (query.channelId && item.channelId !== query.channelId) return false;
      if (query.status && item.status !== query.status) return false;
      if (query.nicheTag && !item.nicheTags.includes(query.nicheTag)) return false;
      if (query.search?.trim()) {
        const needle = query.search.trim().toLowerCase();
        if (
          !item.title.toLowerCase().includes(needle) &&
          !(item.handle ?? '').toLowerCase().includes(needle)
        ) {
          return false;
        }
      }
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

  public async saveCompetitor(
    doc: ICompetitorDocument,
  ): Promise<ICompetitorDocument> {
    doc.updatedAt = new Date();
    return doc;
  }

  public async softDeleteInWorkspace(
    workspaceId: string,
    competitorId: string,
  ): Promise<ICompetitorDocument | null> {
    const doc = await this.findByIdInWorkspace(workspaceId, competitorId);
    if (!doc) return null;
    doc.isDeleted = true;
    doc.deletedAt = new Date();
    return doc;
  }
}

class InMemoryChannelRepository implements IChannelRepository {
  public channels: IChannelDocument[] = [];
  public async findById(id: string) {
    return this.channels.find((c) => String(c._id) === id && !c.isDeleted) ?? null;
  }
  public async findByIdInWorkspace(workspaceId: string, channelId: string) {
    return (
      this.channels.find(
        (c) =>
          String(c._id) === channelId &&
          c.workspaceId === workspaceId &&
          !c.isDeleted,
      ) ?? null
    );
  }
  public async findByIdInWorkspaceWithCredentials(
    workspaceId: string,
    channelId: string,
  ) {
    return this.findByIdInWorkspace(workspaceId, channelId);
  }
  public async findByIdWithCredentials(id: string) {
    return this.findById(id);
  }
  public async findByWorkspaceAndYoutubeId() {
    return null;
  }
  public async listByWorkspace() {
    return [];
  }
  public async upsertConnectedChannel(data: UpsertConnectedChannelRecord) {
    const doc = new ChannelModel({ ...data, isActive: true, isDeleted: false });
    this.channels.push(doc);
    return doc;
  }
  public async updateChannelSettings(
    _w: string,
    _c: string,
    _p: ChannelSettingsPatch,
  ) {
    return null;
  }
  public async updateChannelCredentials() {
    return null;
  }
  public async markChannelAuthError() {
    return null;
  }
  public async updateSyncState(
    _w: string,
    _c: string,
    _p: ChannelSyncStatePatch,
  ) {
    return null;
  }
  public async setDefaultChannel() {
    return null;
  }
  public async softDeleteChannel() {
    return null;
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

describe('Phase 87: Competitor Tracking API (/api/v1/competitors)', () => {
  let app: express.Express;
  let workspaceId: string;
  let otherWorkspaceId: string;
  let channelId: string;
  let auditRepo: InMemoryAuditLogRepository;
  let ownerToken: string;
  let viewerToken: string;
  let foreignToken: string;

  beforeEach(async () => {
    const workspaceRepo = new InMemoryWorkspaceRepository();
    const channelRepo = new InMemoryChannelRepository();
    const competitorRepo = new InMemoryCompetitorRepository();
    auditRepo = new InMemoryAuditLogRepository();

    const ws = await workspaceRepo.createWorkspace({
      name: 'Competitor Studio',
      slug: 'comp-studio',
      ownerId: 'owner-87',
      tier: SubscriptionTier.PRO,
      members: [
        { userId: 'owner-87', role: UserRole.OWNER, joinedAt: new Date() },
        { userId: 'viewer-87', role: UserRole.VIEWER, joinedAt: new Date() },
      ],
      quotaConfig: {
        dailyQuotaLimit: 10000,
        reservedUploadQuota: 6000,
        circuitBreakerPercent: 85,
      },
    });
    workspaceId = String(ws._id);

    const otherWs = await workspaceRepo.createWorkspace({
      name: 'Foreign Studio 87',
      slug: 'foreign-87',
      ownerId: 'foreign-87',
      tier: SubscriptionTier.PRO,
      members: [{ userId: 'foreign-87', role: UserRole.OWNER, joinedAt: new Date() }],
      quotaConfig: {
        dailyQuotaLimit: 10000,
        reservedUploadQuota: 6000,
        circuitBreakerPercent: 85,
      },
    });
    otherWorkspaceId = String(otherWs._id);

    const ch = await channelRepo.upsertConnectedChannel({
      workspaceId,
      youtubeChannelId: 'UC_COMP_HOST_87',
      metadata: {
        title: 'Creator Host',
        description: 'Host',
        defaultLanguage: 'en',
        subscriberCount: 40_000,
        videoCount: 20,
        viewCount: 400_000,
      },
      quotaBudget: {
        allocatedDailyUnits: 10000,
        usedTodayUnits: 0,
        lastResetDatePst: '2026-12-07',
      },
      credentials: {
        accessTokenEncrypted: {
          iv: 'iv',
          ciphertext: 'ct',
          tag: 'tag',
          encryptedAt: new Date(),
        },
        refreshTokenEncrypted: {
          iv: 'iv',
          ciphertext: 'ct',
          tag: 'tag',
          encryptedAt: new Date(),
        },
        tokenExpiresAt: new Date(Date.now() + 3600_000),
        scopes: [],
      },
    });
    channelId = String(ch._id);

    ownerToken = signAccessToken({
      sub: 'owner-87',
      email: 'owner87@studio.test',
      role: UserRole.OWNER,
    });
    viewerToken = signAccessToken({
      sub: 'viewer-87',
      email: 'viewer87@studio.test',
      role: UserRole.VIEWER,
    });
    foreignToken = signAccessToken({
      sub: 'foreign-87',
      email: 'foreign87@studio.test',
      role: UserRole.OWNER,
    });

    const service = new CompetitorService({
      competitorRepo,
      channelRepo,
      audit: new AuditService(auditRepo),
      nowProvider: () => new Date('2026-12-07T18:00:00.000Z'),
    });
    const controller = new CompetitorController(service);

    app = express();
    app.use(requestIdMiddleware);
    app.use(express.json());
    app.use(
      '/api/v1/competitors',
      createCompetitorRouter(controller, createRequireWorkspaceMember(workspaceRepo)),
    );
    app.use(errorMiddleware);
  });

  it('tracks competitors, computes outlier VPH summary, syncs snapshots, and soft-deletes', async () => {
    const trackRes = await request(app)
      .post('/api/v1/competitors')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        channelId,
        youtubeChannelId: 'UC_BYTEMAX',
        title: 'ByteMax Systems',
        handle: '@bytemax',
        nicheTags: ['redis', 'system-design'],
        subscriberCount: 180_000,
        totalViews: 18_000_000,
        videoCount: 120,
        uploadCadencePerWeek: 2.5,
        recentVideos: [
          {
            youtubeVideoId: 'yt_out_1',
            title: 'Zero-Allocation Ring Buffers',
            publishedAt: '2026-12-07T08:00:00.000Z',
            views: 40_000,
            likes: 2200,
            comments: 140,
          },
        ],
      });

    expect(trackRes.status).toBe(201);
    const competitorId = trackRes.body.data.competitor.id as string;
    expect(trackRes.body.data.competitor.avgViewsPerVideo).toBe(150_000);
    expect(
      trackRes.body.data.competitor.recentVideos[0].viewsPerHour,
    ).toBeGreaterThan(3900);

    const listRes = await request(app)
      .get('/api/v1/competitors')
      .query({ nicheTag: 'redis' })
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);

    expect(listRes.status).toBe(200);
    expect(listRes.body.data.competitors).toHaveLength(1);
    expect(listRes.body.data.summary.totalTracked).toBe(1);
    expect(listRes.body.data.summary.topOutlierVideos[0].title).toBe(
      'Zero-Allocation Ring Buffers',
    );

    const syncRes = await request(app)
      .post(`/api/v1/competitors/${competitorId}/sync`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({ subscriberCount: 185_000, totalViews: 19_200_000, videoCount: 120 });

    expect(syncRes.status).toBe(200);
    expect(syncRes.body.data.competitor.subscriberCount).toBe(185_000);
    expect(syncRes.body.data.competitor.avgViewsPerVideo).toBe(160_000);

    const delRes = await request(app)
      .delete(`/api/v1/competitors/${competitorId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId);
    expect(delRes.status).toBe(200);
    expect(delRes.body.data.deleted).toBe(true);
    expect(auditRepo.entries.length).toBeGreaterThanOrEqual(3);
  });

  it('enforces VIEWER read-only RBAC and tenant isolation', async () => {
    const createRes = await request(app)
      .post('/api/v1/competitors')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        channelId,
        youtubeChannelId: 'UC_COMP_RBAC',
        title: 'RBAC Rival',
      });
    const compId = createRes.body.data.competitor.id as string;

    const viewerTrack = await request(app)
      .post('/api/v1/competitors')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        channelId,
        youtubeChannelId: 'UC_BLOCKED',
        title: 'Blocked',
      });
    expect(viewerTrack.status).toBe(403);

    const viewerDelete = await request(app)
      .delete(`/api/v1/competitors/${compId}`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);
    expect(viewerDelete.status).toBe(403);

    const crossTenant = await request(app)
      .get('/api/v1/competitors')
      .set('Authorization', `Bearer ${foreignToken}`)
      .set('x-workspace-id', workspaceId);
    expect(crossTenant.status).toBe(403);

    const foreignDelete = await request(app)
      .delete(`/api/v1/competitors/${compId}`)
      .set('Authorization', `Bearer ${foreignToken}`)
      .set('x-workspace-id', otherWorkspaceId);
    expect(foreignDelete.status).toBe(404);
  });
});
