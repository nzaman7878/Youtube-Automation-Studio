import { beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import {
  PrivacyStatus,
  SubscriptionTier,
  UserRole,
  VideoPipelineStatus,
  YOUTUBE_THUMBNAIL_MAX_BYTES,
  type ListMediaAssetsQueryInput,
} from '@yt-studio/shared';
import { AuditLogModel, type IAuditLogDocument } from '../models/audit-log.model.js';
import { ChannelModel, type IChannelDocument } from '../models/channel.model.js';
import {
  MediaAssetModel,
  type IMediaAssetDocument,
} from '../models/media-asset.model.js';
import { VideoModel, type IVideoDocument } from '../models/video.model.js';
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
  type CreateMediaAssetRecord,
  type IMediaAssetRepository,
} from '../repositories/media-asset.repository.js';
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
import { AssetController } from '../controllers/asset.controller.js';
import { errorMiddleware } from '../middlewares/error.middleware.js';
import { requestIdMiddleware } from '../middlewares/request-id.middleware.js';
import { createRequireWorkspaceMember } from '../middlewares/workspace.middleware.js';
import { createAssetRouter } from '../routes/asset.routes.js';
import { AssetService } from '../services/asset.service.js';
import { AuditService } from '../services/audit.service.js';
import {
  InMemoryVideoCacheStore,
  VideoCacheService,
} from '../services/video-cache.service.js';
import { signAccessToken } from '../utils/jwt.js';

class InMemoryMediaAssetRepository implements IMediaAssetRepository {
  public assets: IMediaAssetDocument[] = [];

  public async createAsset(data: CreateMediaAssetRecord): Promise<IMediaAssetDocument> {
    const doc = new MediaAssetModel({
      ...data,
      isDeleted: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    this.assets.push(doc);
    return doc;
  }

  public async findByIdInWorkspace(
    workspaceId: string,
    assetId: string,
  ): Promise<IMediaAssetDocument | null> {
    return (
      this.assets.find(
        (a) =>
          String(a._id) === assetId &&
          a.workspaceId === workspaceId &&
          !a.isDeleted,
      ) ?? null
    );
  }

  public async listByWorkspace(
    workspaceId: string,
    query: Partial<ListMediaAssetsQueryInput> = {},
  ): Promise<PaginatedResult<IMediaAssetDocument>> {
    const filtered = this.assets.filter((item) => {
      if (item.workspaceId !== workspaceId || item.isDeleted) return false;
      if (query.channelId && item.channelId !== query.channelId) return false;
      if (query.videoId && item.videoId !== query.videoId) return false;
      if (query.kind && item.kind !== query.kind) return false;
      if (query.search?.trim()) {
        const needle = query.search.trim().toLowerCase();
        const matchesName = item.filename.toLowerCase().includes(needle);
        const matchesKey = item.storageKey.toLowerCase().includes(needle);
        if (!matchesName && !matchesKey) return false;
      }
      return true;
    });

    const page = query.page ?? 1;
    const limit = query.limit ?? 24;
    const start = (page - 1) * limit;
    const data = filtered.slice(start, start + limit);

    return {
      data,
      total: filtered.length,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(filtered.length / limit)),
    };
  }

  public async updateVideoAttachment(
    workspaceId: string,
    assetId: string,
    videoId: string,
  ): Promise<IMediaAssetDocument | null> {
    const doc = await this.findByIdInWorkspace(workspaceId, assetId);
    if (!doc) return null;
    doc.videoId = videoId;
    return doc;
  }

  public async softDeleteInWorkspace(
    workspaceId: string,
    assetId: string,
  ): Promise<IMediaAssetDocument | null> {
    const doc = await this.findByIdInWorkspace(workspaceId, assetId);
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
    if (patch.status !== undefined) doc.status = patch.status;
    if (patch.metadata !== undefined) doc.metadata = patch.metadata;
    if (patch.assets !== undefined) {
      doc.assets = { ...doc.assets, ...patch.assets };
    }
    if (patch.script !== undefined) doc.script = patch.script;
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

describe('Phase 80: Asset Manager API (/api/v1/assets)', () => {
  let app: express.Express;
  let workspaceId: string;
  let otherWorkspaceId: string;
  let channelId: string;
  let videoId: string;
  let videoRepo: InMemoryVideoRepository;
  let assetRepo: InMemoryMediaAssetRepository;
  let auditRepo: InMemoryAuditLogRepository;
  let ownerToken: string;
  let viewerToken: string;
  let foreignToken: string;

  beforeEach(async () => {
    const workspaceRepo = new InMemoryWorkspaceRepository();
    const channelRepo = new InMemoryChannelRepository();
    videoRepo = new InMemoryVideoRepository();
    assetRepo = new InMemoryMediaAssetRepository();
    auditRepo = new InMemoryAuditLogRepository();

    const ws = await workspaceRepo.createWorkspace({
      name: 'Asset Studio',
      slug: 'asset-studio',
      ownerId: 'owner-80',
      tier: SubscriptionTier.PRO,
      members: [
        { userId: 'owner-80', role: UserRole.OWNER, joinedAt: new Date() },
        { userId: 'viewer-80', role: UserRole.VIEWER, joinedAt: new Date() },
      ],
      quotaConfig: {
        dailyQuotaLimit: 10000,
        reservedUploadQuota: 6000,
        circuitBreakerPercent: 85,
      },
    });
    workspaceId = String(ws._id);

    const otherWs = await workspaceRepo.createWorkspace({
      name: 'Foreign Asset Studio',
      slug: 'foreign-asset-studio',
      ownerId: 'foreign-80',
      tier: SubscriptionTier.PRO,
      members: [{ userId: 'foreign-80', role: UserRole.OWNER, joinedAt: new Date() }],
      quotaConfig: {
        dailyQuotaLimit: 10000,
        reservedUploadQuota: 6000,
        circuitBreakerPercent: 85,
      },
    });
    otherWorkspaceId = String(otherWs._id);

    const channel = await channelRepo.upsertConnectedChannel({
      workspaceId,
      youtubeChannelId: 'UC_ASSET_80',
      metadata: {
        title: 'Asset Lab Channel',
        description: 'Tech deep dives',
        defaultLanguage: 'en',
        subscriberCount: 5000,
        videoCount: 20,
        viewCount: 100000,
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
        tokenExpiresAt: new Date(Date.now() + 3600 * 1000),
        scopes: ['https://www.googleapis.com/auth/youtube'],
      },
    });
    channelId = String(channel._id);

    const video = await videoRepo.createDraftVideo({
      workspaceId,
      channelId,
      status: VideoPipelineStatus.SEO_REVIEW,
      metadata: {
        title: 'Asset Attachment Video',
        description: 'Testing thumbnail and video assets',
        tags: ['assets', 'youtube'],
        categoryId: '28',
        privacyStatus: PrivacyStatus.PRIVATE,
        playlistIds: [],
      },
    });
    videoId = String(video._id);

    ownerToken = signAccessToken({
      sub: 'owner-80',
      email: 'owner80@studio.test',
      role: UserRole.OWNER,
    });
    viewerToken = signAccessToken({
      sub: 'viewer-80',
      email: 'viewer80@studio.test',
      role: UserRole.VIEWER,
    });
    foreignToken = signAccessToken({
      sub: 'foreign-80',
      email: 'foreign80@studio.test',
      role: UserRole.OWNER,
    });

    const auditService = new AuditService(auditRepo);
    const cacheService = new VideoCacheService(new InMemoryVideoCacheStore());
    const service = new AssetService({
      assetRepo,
      channelRepo,
      videoRepo,
      videoCache: cacheService,
      audit: auditService,
    });
    const controller = new AssetController(service);

    app = express();
    app.use(requestIdMiddleware);
    app.use(express.json());
    app.use(
      '/api/v1/assets',
      createAssetRouter(controller, createRequireWorkspaceMember(workspaceRepo)),
    );
    app.use(errorMiddleware);
  });

  it('rejects thumbnails exceeding 2 MiB or using unsupported MIME types with 400', async () => {
    const oversizedRes = await request(app)
      .post('/api/v1/assets')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        channelId,
        kind: 'THUMBNAIL',
        filename: 'huge-thumb.png',
        mimeType: 'image/png',
        sizeBytes: YOUTUBE_THUMBNAIL_MAX_BYTES + 1,
      });

    expect(oversizedRes.status).toBe(400);
    expect(oversizedRes.body.error.message).toMatch(/2 MiB/i);

    const wrongMimeRes = await request(app)
      .post('/api/v1/assets')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        channelId,
        kind: 'THUMBNAIL',
        filename: 'thumb.webp',
        mimeType: 'image/webp',
        sizeBytes: 120_000,
      });

    expect(wrongMimeRes.status).toBe(400);
    expect(wrongMimeRes.body.error.message).toMatch(/image\/png or image\/jpeg/i);
  });

  it('creates, lists with storage summary, attaches to video assets, and soft-deletes assets', async () => {
    const createThumbRes = await request(app)
      .post('/api/v1/assets')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        channelId,
        kind: 'THUMBNAIL',
        filename: 'Hero Thumb.png',
        mimeType: 'image/png',
        sizeBytes: 512_000,
        publicUrl: 'https://cdn.example.com/hero-thumb.png',
        width: 1280,
        height: 720,
        tags: ['hero', 'ctr'],
      });

    expect(createThumbRes.status).toBe(201);
    const thumbId = createThumbRes.body.data.asset.id as string;
    expect(createThumbRes.body.data.asset.storageKey).toContain('hero-thumb.png');

    const createSrtRes = await request(app)
      .post('/api/v1/assets')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        channelId,
        kind: 'CAPTIONS_SRT',
        filename: 'captions-en.srt',
        mimeType: 'application/x-subrip',
        sizeBytes: 8_192,
        tags: ['en'],
      });

    expect(createSrtRes.status).toBe(201);
    const srtId = createSrtRes.body.data.asset.id as string;

    const listRes = await request(app)
      .get('/api/v1/assets')
      .query({ kind: 'THUMBNAIL', search: 'hero' })
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId);

    expect(listRes.status).toBe(200);
    expect(listRes.body.data.assets).toHaveLength(1);
    expect(listRes.body.data.summary.totalFiles).toBe(2);
    expect(listRes.body.data.summary.totalBytes).toBe(520_192);
    expect(listRes.body.data.summary.byKind.THUMBNAIL.count).toBe(1);
    expect(listRes.body.data.summary.byKind.CAPTIONS_SRT.count).toBe(1);

    const attachThumbRes = await request(app)
      .post(`/api/v1/assets/${thumbId}/attach`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({ videoId });

    expect(attachThumbRes.status).toBe(200);
    expect(attachThumbRes.body.data.asset.videoId).toBe(videoId);
    expect(attachThumbRes.body.data.video.assets.thumbnailStorageKey).toBe(
      createThumbRes.body.data.asset.storageKey,
    );
    expect(attachThumbRes.body.data.video.assets.thumbnailUrl).toBe(
      'https://cdn.example.com/hero-thumb.png',
    );

    const attachSrtRes = await request(app)
      .post(`/api/v1/assets/${srtId}/attach`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({ videoId });

    expect(attachSrtRes.status).toBe(200);
    expect(attachSrtRes.body.data.video.assets.srtStorageKey).toBe(
      createSrtRes.body.data.asset.storageKey,
    );

    const deleteRes = await request(app)
      .delete(`/api/v1/assets/${srtId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId);

    expect(deleteRes.status).toBe(200);
    expect(deleteRes.body.data.deleted).toBe(true);

    const afterDeleteList = await request(app)
      .get('/api/v1/assets')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId);
    expect(afterDeleteList.body.data.summary.totalFiles).toBe(1);
    expect(auditRepo.entries.length).toBeGreaterThanOrEqual(4);
  });

  it('enforces VIEWER read-only RBAC and workspace tenant isolation', async () => {
    const createRes = await request(app)
      .post('/api/v1/assets')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        channelId,
        kind: 'THUMBNAIL',
        filename: 'rbac-thumb.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: 256_000,
      });
    const assetId = createRes.body.data.asset.id as string;

    const viewerRead = await request(app)
      .get('/api/v1/assets')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);
    expect(viewerRead.status).toBe(200);

    const viewerWrite = await request(app)
      .post('/api/v1/assets')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        channelId,
        kind: 'THUMBNAIL',
        filename: 'blocked.png',
        mimeType: 'image/png',
        sizeBytes: 120_000,
      });
    expect(viewerWrite.status).toBe(403);

    const viewerAttach = await request(app)
      .post(`/api/v1/assets/${assetId}/attach`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({ videoId });
    expect(viewerAttach.status).toBe(403);

    const viewerDelete = await request(app)
      .delete(`/api/v1/assets/${assetId}`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);
    expect(viewerDelete.status).toBe(403);

    const crossTenantBlocked = await request(app)
      .get('/api/v1/assets')
      .set('Authorization', `Bearer ${foreignToken}`)
      .set('x-workspace-id', workspaceId);
    expect(crossTenantBlocked.status).toBe(403);

    const foreignAttach = await request(app)
      .post(`/api/v1/assets/${assetId}/attach`)
      .set('Authorization', `Bearer ${foreignToken}`)
      .set('x-workspace-id', otherWorkspaceId)
      .send({ videoId });
    expect(foreignAttach.status).toBe(404);

    const foreignDelete = await request(app)
      .delete(`/api/v1/assets/${assetId}`)
      .set('Authorization', `Bearer ${foreignToken}`)
      .set('x-workspace-id', otherWorkspaceId);
    expect(foreignDelete.status).toBe(404);
  });
});
