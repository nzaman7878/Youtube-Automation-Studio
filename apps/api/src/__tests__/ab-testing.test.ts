import { beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import {
  ABTestType,
  PrivacyStatus,
  SubscriptionTier,
  UserRole,
  VideoPipelineStatus,
  type ListABTestsQueryInput,
} from '@yt-studio/shared';
import { ABTestModel, type IABTestDocument } from '../models/ab-test.model.js';
import { AuditLogModel, type IAuditLogDocument } from '../models/audit-log.model.js';
import { ChannelModel, type IChannelDocument } from '../models/channel.model.js';
import { VideoModel, type IVideoDocument } from '../models/video.model.js';
import { WorkspaceModel, type IWorkspaceDocument } from '../models/workspace.model.js';
import {
  type CreateABTestRecord,
  type IABTestRepository,
} from '../repositories/ab-test.repository.js';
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
  type CreateDraftVideoRecord,
  type IVideoRepository,
  type UpdateUploadSessionPatch,
  type UpsertSyncedVideoRecord,
} from '../repositories/video.repository.js';
import {
  type CreateWorkspaceRecord,
  type IWorkspaceRepository,
} from '../repositories/workspace.repository.js';
import { ABTestController } from '../controllers/ab-test.controller.js';
import { errorMiddleware } from '../middlewares/error.middleware.js';
import { requestIdMiddleware } from '../middlewares/request-id.middleware.js';
import { createRequireWorkspaceMember } from '../middlewares/workspace.middleware.js';
import { createABTestRouter } from '../routes/ab-test.routes.js';
import { ABTestService } from '../services/ab-test.service.js';
import { AuditService } from '../services/audit.service.js';
import {
  InMemoryVideoCacheStore,
  VideoCacheService,
} from '../services/video-cache.service.js';
import { signAccessToken } from '../utils/jwt.js';

class InMemoryABTestRepository implements IABTestRepository {
  public tests: IABTestDocument[] = [];

  public async createTest(data: CreateABTestRecord): Promise<IABTestDocument> {
    const doc = new ABTestModel({
      ...data,
      isDeleted: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    this.tests.push(doc);
    return doc;
  }

  public async findByIdInWorkspace(
    workspaceId: string,
    testId: string,
  ): Promise<IABTestDocument | null> {
    return (
      this.tests.find(
        (t) =>
          String(t._id) === testId &&
          t.workspaceId === workspaceId &&
          !t.isDeleted,
      ) ?? null
    );
  }

  public async listByWorkspace(
    workspaceId: string,
    query: Partial<ListABTestsQueryInput> = {},
  ): Promise<PaginatedResult<IABTestDocument>> {
    const filtered = this.tests.filter((t) => {
      if (t.workspaceId !== workspaceId || t.isDeleted) return false;
      if (query.channelId && t.channelId !== query.channelId) return false;
      if (query.videoId && t.videoId !== query.videoId) return false;
      if (query.status && t.status !== query.status) return false;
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

  public async saveTest(doc: IABTestDocument): Promise<IABTestDocument> {
    doc.updatedAt = new Date();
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

class InMemoryVideoRepository implements IVideoRepository {
  public videos: IVideoDocument[] = [];
  public async findByIdInWorkspace(workspaceId: string, videoId: string) {
    return (
      this.videos.find(
        (v) =>
          String(v._id) === videoId &&
          v.workspaceId === workspaceId &&
          !v.isDeleted,
      ) ?? null
    );
  }
  public async findByYouTubeIdInWorkspace() {
    return null;
  }
  public async listByWorkspace(): Promise<PaginatedResult<IVideoDocument>> {
    return { data: [], total: 0, page: 1, limit: 20, totalPages: 1 };
  }
  public async listScheduledByWorkspace(): Promise<PaginatedResult<IVideoDocument>> {
    return { data: [], total: 0, page: 1, limit: 20, totalPages: 1 };
  }
  public async findDueScheduledVideos() {
    return [];
  }
  public async createDraftVideo(data: CreateDraftVideoRecord) {
    const doc = new VideoModel({ ...data, isDeleted: false });
    this.videos.push(doc);
    return doc;
  }
  public async updateUploadSessionState(
    workspaceId: string,
    videoId: string,
    patch: UpdateUploadSessionPatch,
  ) {
    const doc = await this.findByIdInWorkspace(workspaceId, videoId);
    if (!doc) return null;
    if (patch.metadata !== undefined) doc.metadata = patch.metadata;
    if (patch.assets !== undefined) {
      doc.assets = { ...doc.assets, ...patch.assets };
    }
    return doc;
  }
  public async upsertSyncedVideo(data: UpsertSyncedVideoRecord) {
    const doc = new VideoModel({ ...data, isDeleted: false });
    this.videos.push(doc);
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

describe('Phase 86: Title & Thumbnail A/B Testing API (/api/v1/ab-tests)', () => {
  let app: express.Express;
  let workspaceId: string;
  let otherWorkspaceId: string;
  let channelId: string;
  let videoId: string;
  let videoRepo: InMemoryVideoRepository;
  let ownerToken: string;
  let viewerToken: string;
  let foreignToken: string;

  beforeEach(async () => {
    const workspaceRepo = new InMemoryWorkspaceRepository();
    const channelRepo = new InMemoryChannelRepository();
    videoRepo = new InMemoryVideoRepository();
    const testRepo = new InMemoryABTestRepository();
    const auditRepo = new InMemoryAuditLogRepository();

    const ws = await workspaceRepo.createWorkspace({
      name: 'Experiment Studio',
      slug: 'exp-studio',
      ownerId: 'owner-86',
      tier: SubscriptionTier.PRO,
      members: [
        { userId: 'owner-86', role: UserRole.OWNER, joinedAt: new Date() },
        { userId: 'viewer-86', role: UserRole.VIEWER, joinedAt: new Date() },
      ],
      quotaConfig: {
        dailyQuotaLimit: 10000,
        reservedUploadQuota: 6000,
        circuitBreakerPercent: 85,
      },
    });
    workspaceId = String(ws._id);

    const otherWs = await workspaceRepo.createWorkspace({
      name: 'Foreign Studio 86',
      slug: 'foreign-86',
      ownerId: 'foreign-86',
      tier: SubscriptionTier.PRO,
      members: [{ userId: 'foreign-86', role: UserRole.OWNER, joinedAt: new Date() }],
      quotaConfig: {
        dailyQuotaLimit: 10000,
        reservedUploadQuota: 6000,
        circuitBreakerPercent: 85,
      },
    });
    otherWorkspaceId = String(otherWs._id);

    const ch = await channelRepo.upsertConnectedChannel({
      workspaceId,
      youtubeChannelId: 'UC_AB_86',
      metadata: {
        title: 'Experiment Lab',
        description: 'CTR Testing',
        defaultLanguage: 'en',
        subscriberCount: 50_000,
        videoCount: 25,
        viewCount: 600_000,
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

    const vid = await videoRepo.createDraftVideo({
      workspaceId,
      channelId,
      status: VideoPipelineStatus.PUBLISHED,
      metadata: {
        title: 'Original Title',
        description: 'Desc',
        tags: ['ab'],
        categoryId: '28',
        privacyStatus: PrivacyStatus.PUBLIC,
        playlistIds: [],
      },
    });
    videoId = String(vid._id);

    ownerToken = signAccessToken({
      sub: 'owner-86',
      email: 'owner86@studio.test',
      role: UserRole.OWNER,
    });
    viewerToken = signAccessToken({
      sub: 'viewer-86',
      email: 'viewer86@studio.test',
      role: UserRole.VIEWER,
    });
    foreignToken = signAccessToken({
      sub: 'foreign-86',
      email: 'foreign86@studio.test',
      role: UserRole.OWNER,
    });

    const service = new ABTestService({
      testRepo,
      channelRepo,
      videoRepo,
      videoCache: new VideoCacheService(new InMemoryVideoCacheStore()),
      audit: new AuditService(auditRepo),
    });
    const controller = new ABTestController(service);

    app = express();
    app.use(requestIdMiddleware);
    app.use(express.json());
    app.use(
      '/api/v1/ab-tests',
      createABTestRouter(controller, createRequireWorkspaceMember(workspaceRepo)),
    );
    app.use(errorMiddleware);
  });

  it('creates, starts, rotates active variants, records statistically significant impressions/clicks, and applies concluded winner to VideoModel', async () => {
    const createRes = await request(app)
      .post('/api/v1/ab-tests')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        channelId,
        videoId,
        testType: ABTestType.TITLE_AND_THUMBNAIL,
        rotationIntervalHours: 12,
        variants: [
          {
            label: 'Variant A',
            title: 'Original Title A',
            thumbnailUrl: 'https://cdn.example.com/a.png',
          },
          {
            label: 'Variant B',
            title: 'High-Curiosity Title B',
            thumbnailUrl: 'https://cdn.example.com/b.png',
          },
        ],
      });

    expect(createRes.status).toBe(201);
    const testId = createRes.body.data.test.id as string;
    const varAId = createRes.body.data.test.variants[0].id as string;
    const varBId = createRes.body.data.test.variants[1].id as string;

    const startRes = await request(app)
      .post(`/api/v1/ab-tests/${testId}/start`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId);
    expect(startRes.status).toBe(200);
    expect(startRes.body.data.test.status).toBe('RUNNING');

    const rotateRes = await request(app)
      .post(`/api/v1/ab-tests/${testId}/rotate`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId);
    expect(rotateRes.status).toBe(200);
    expect(rotateRes.body.data.test.currentVariantIndex).toBe(1);
    const updatedVid = await videoRepo.findByIdInWorkspace(workspaceId, videoId);
    expect(updatedVid?.metadata.title).toBe('High-Curiosity Title B');
    expect(updatedVid?.assets.thumbnailUrl).toBe('https://cdn.example.com/b.png');

    await request(app)
      .post(`/api/v1/ab-tests/${testId}/variants/${varAId}/metrics`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({ impressionsDelta: 5000, clicksDelta: 220, watchTimeMinutesDelta: 900 });

    const metricsBRes = await request(app)
      .post(`/api/v1/ab-tests/${testId}/variants/${varBId}/metrics`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({ impressionsDelta: 5000, clicksDelta: 410, watchTimeMinutesDelta: 1700 });

    expect(metricsBRes.status).toBe(200);
    expect(metricsBRes.body.data.significance.isStatisticallySignificant).toBe(true);
    expect(metricsBRes.body.data.significance.leadingVariantId).toBe(varBId);

    const concludeRes = await request(app)
      .post(`/api/v1/ab-tests/${testId}/conclude`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({});
    expect(concludeRes.status).toBe(200);
    expect(concludeRes.body.data.test.status).toBe('CONCLUDED');
    expect(concludeRes.body.data.test.winnerVariantId).toBe(varBId);
  });

  it('validates testType variant requirements (400), enforces VIEWER RBAC (403), and blocks cross-tenant access', async () => {
    const invalidRes = await request(app)
      .post('/api/v1/ab-tests')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        channelId,
        videoId,
        testType: ABTestType.THUMBNAIL,
        variants: [{ label: 'Missing Thumb A' }, { label: 'Missing Thumb B' }],
      });
    expect(invalidRes.status).toBe(400);

    const viewerRead = await request(app)
      .get('/api/v1/ab-tests')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);
    expect(viewerRead.status).toBe(200);

    const viewerCreate = await request(app)
      .post('/api/v1/ab-tests')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        channelId,
        videoId,
        testType: ABTestType.TITLE,
        variants: [
          { label: 'A', title: 'Title A' },
          { label: 'B', title: 'Title B' },
        ],
      });
    expect(viewerCreate.status).toBe(403);

    const crossTenant = await request(app)
      .get('/api/v1/ab-tests')
      .set('Authorization', `Bearer ${foreignToken}`)
      .set('x-workspace-id', workspaceId);
    expect(crossTenant.status).toBe(403);

    const foreignCreate = await request(app)
      .post('/api/v1/ab-tests')
      .set('Authorization', `Bearer ${foreignToken}`)
      .set('x-workspace-id', otherWorkspaceId)
      .send({
        channelId,
        videoId,
        testType: ABTestType.TITLE,
        variants: [
          { label: 'A', title: 'Title A' },
          { label: 'B', title: 'Title B' },
        ],
      });
    expect(foreignCreate.status).toBe(404);
  });
});
