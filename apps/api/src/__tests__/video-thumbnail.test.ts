import { describe, it, expect, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import {
  AuditAction,
  AuditTarget,
  PrivacyStatus,
  QuotaConstants,
  SubscriptionTier,
  UserRole,
  VideoPipelineStatus,
  YOUTUBE_OAUTH_SCOPES,
  YOUTUBE_THUMBNAIL_MAX_BYTES,
} from '@yt-studio/shared';
import { ChannelModel, type IChannelDocument } from '../models/channel.model.js';
import {
  type ChannelSettingsPatch,
  type ChannelSyncStatePatch,
  type IChannelRepository,
  type UpsertConnectedChannelRecord,
} from '../repositories/channel.repository.js';
import { VideoModel, type IVideoDocument } from '../models/video.model.js';
import {
  type CreateDraftVideoRecord,
  type IVideoRepository,
  type ListVideosFilter,
  type UpdateUploadSessionPatch,
  type UpsertSyncedVideoRecord,
} from '../repositories/video.repository.js';
import { type PaginatedResult } from '../repositories/base.repository.js';
import { WorkspaceModel, type IWorkspaceDocument } from '../models/workspace.model.js';
import {
  type CreateWorkspaceRecord,
  type IWorkspaceRepository,
} from '../repositories/workspace.repository.js';
import { AuditLogModel, type IAuditLogDocument } from '../models/audit-log.model.js';
import {
  type AuditLogPage,
  type CreateAuditLogRecord,
  type IAuditLogRepository,
} from '../repositories/audit-log.repository.js';
import { AuditService } from '../services/audit.service.js';
import { InMemoryQuotaStore } from '../services/quota-store.js';
import { QuotaTrackerService } from '../services/quota-tracker.service.js';
import {
  type AccessTokenResolution,
  type IChannelTokenService,
} from '../services/channel-token.service.js';
import {
  YouTubeClientService,
  type FetchLike,
} from '../services/youtube-client.service.js';
import { ChannelSyncService } from '../services/channel-sync.service.js';
import {
  InMemoryVideoCacheStore,
  VideoCacheService,
} from '../services/video-cache.service.js';
import { VideoSyncService } from '../services/video-sync.service.js';
import { VideoUploadService } from '../services/video-upload.service.js';
import { VideoMetadataService } from '../services/video-metadata.service.js';
import {
  VideoThumbnailService,
  inspectThumbnailImage,
} from '../services/video-thumbnail.service.js';
import { VideoController } from '../controllers/video.controller.js';
import { createVideoRouter } from '../routes/video.routes.js';
import { createRequireWorkspaceMember } from '../middlewares/workspace.middleware.js';
import { signAccessToken } from '../utils/jwt.js';
import { requestIdMiddleware } from '../middlewares/request-id.middleware.js';
import { errorMiddleware } from '../middlewares/error.middleware.js';

class InMemoryChannelRepository implements IChannelRepository {
  public channels: IChannelDocument[] = [];
  public async findById(id: string): Promise<IChannelDocument | null> {
    return this.channels.find((c) => String(c._id) === id && !c.isDeleted) ?? null;
  }
  public async findByIdInWorkspace(
    workspaceId: string,
    channelId: string,
  ): Promise<IChannelDocument | null> {
    return (
      this.channels.find(
        (c) => String(c._id) === channelId && c.workspaceId === workspaceId && !c.isDeleted,
      ) ?? null
    );
  }
  public async findByIdInWorkspaceWithCredentials(
    workspaceId: string,
    channelId: string,
  ): Promise<IChannelDocument | null> {
    return this.findByIdInWorkspace(workspaceId, channelId);
  }
  public async findByIdWithCredentials(id: string): Promise<IChannelDocument | null> {
    return this.findById(id);
  }
  public async findByWorkspaceAndYoutubeId(): Promise<IChannelDocument | null> {
    return null;
  }
  public async listByWorkspace(): Promise<IChannelDocument[]> {
    return [];
  }
  public async upsertConnectedChannel(
    data: UpsertConnectedChannelRecord,
  ): Promise<IChannelDocument> {
    const doc = new ChannelModel(data);
    this.channels.push(doc);
    return doc;
  }
  public async updateChannelSettings(
    _w: string,
    _c: string,
    _p: ChannelSettingsPatch,
  ): Promise<IChannelDocument | null> {
    return null;
  }
  public async updateChannelCredentials(): Promise<IChannelDocument | null> {
    return null;
  }
  public async markChannelAuthError(): Promise<IChannelDocument | null> {
    return null;
  }
  public async updateSyncState(
    _w: string,
    _c: string,
    _p: ChannelSyncStatePatch,
  ): Promise<IChannelDocument | null> {
    return null;
  }
  public async setDefaultChannel(): Promise<IChannelDocument | null> {
    return null;
  }
  public async softDeleteChannel(): Promise<IChannelDocument | null> {
    return null;
  }
}

class InMemoryVideoRepository implements IVideoRepository {
  public videos: IVideoDocument[] = [];

  public async findByIdInWorkspace(
    workspaceId: string,
    videoId: string,
  ): Promise<IVideoDocument | null> {
    return (
      this.videos.find(
        (v) => String(v._id) === videoId && v.workspaceId === workspaceId && !v.isDeleted,
      ) ?? null
    );
  }

  public async findByYouTubeIdInWorkspace(
    workspaceId: string,
    youtubeVideoId: string,
  ): Promise<IVideoDocument | null> {
    return (
      this.videos.find(
        (v) =>
          v.workspaceId === workspaceId &&
          v.youtubeVideoId === youtubeVideoId &&
          !v.isDeleted,
      ) ?? null
    );
  }

  public async listByWorkspace(
    _workspaceId: string,
    _filter?: ListVideosFilter,
  ): Promise<PaginatedResult<IVideoDocument>> {
    return { data: [], total: 0, page: 1, limit: 20, totalPages: 1 };
  }

  public async listScheduledByWorkspace(): Promise<PaginatedResult<IVideoDocument>> {
    return { data: [], total: 0, page: 1, limit: 20, totalPages: 1 };
  }

  public async findDueScheduledVideos(): Promise<IVideoDocument[]> {
    return [];
  }

  public async createDraftVideo(data: CreateDraftVideoRecord): Promise<IVideoDocument> {
    const doc = new VideoModel({
      workspaceId: data.workspaceId,
      channelId: data.channelId,
      status: data.status,
      metadata: data.metadata,
      assets: {},
      statistics: { viewCount: 0, likeCount: 0, commentCount: 0 },
      uploadProgressPercent: 0,
      isDeleted: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    this.videos.push(doc);
    return doc;
  }

  public async updateUploadSessionState(
    workspaceId: string,
    videoId: string,
    patch: UpdateUploadSessionPatch,
  ): Promise<IVideoDocument | null> {
    const existing = await this.findByIdInWorkspace(workspaceId, videoId);
    if (!existing) return null;
    if (patch.status !== undefined) existing.status = patch.status;
    if (patch.youtubeVideoId !== undefined) existing.youtubeVideoId = patch.youtubeVideoId;
    if (patch.etag !== undefined) existing.etag = patch.etag;
    if (patch.publishedAt !== undefined) existing.publishedAt = patch.publishedAt;
    if (patch.lastSyncedAt !== undefined) existing.lastSyncedAt = patch.lastSyncedAt;
    if (patch.uploadProgressPercent !== undefined) {
      existing.uploadProgressPercent = patch.uploadProgressPercent;
    }
    if (patch.metadata !== undefined) existing.metadata = patch.metadata;
    if (patch.assets !== undefined) existing.assets = { ...existing.assets, ...patch.assets };
    if (patch.resumableUpload !== undefined) existing.resumableUpload = patch.resumableUpload;
    existing.updatedAt = new Date();
    return existing;
  }

  public async upsertSyncedVideo(data: UpsertSyncedVideoRecord): Promise<IVideoDocument> {
    const doc = new VideoModel({ ...data, createdAt: new Date(), updatedAt: new Date() });
    this.videos.push(doc);
    return doc;
  }
}

class InMemoryWorkspaceRepository implements IWorkspaceRepository {
  public workspaces: IWorkspaceDocument[] = [];
  public async findById(id: string): Promise<IWorkspaceDocument | null> {
    return this.workspaces.find((w) => String(w._id) === id && !w.isDeleted) ?? null;
  }
  public async findBySlug(): Promise<IWorkspaceDocument | null> {
    return null;
  }
  public async existsBySlug(): Promise<boolean> {
    return false;
  }
  public async findAllForUser(): Promise<IWorkspaceDocument[]> {
    return [];
  }
  public async createWorkspace(data: CreateWorkspaceRecord): Promise<IWorkspaceDocument> {
    const doc = new WorkspaceModel(data);
    this.workspaces.push(doc);
    return doc;
  }
  public async updateWorkspace(): Promise<IWorkspaceDocument | null> {
    return null;
  }
  public async addMember(): Promise<IWorkspaceDocument | null> {
    return null;
  }
  public async updateMemberRole(): Promise<IWorkspaceDocument | null> {
    return null;
  }
  public async removeMember(): Promise<IWorkspaceDocument | null> {
    return null;
  }
  public async softDeleteWorkspace(): Promise<boolean> {
    return true;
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

function makeTestPng(width = 1280, height = 720): Buffer {
  const buf = Buffer.alloc(32, 0);
  // PNG magic header
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  // Chunk length (13) + 'IHDR'
  buf.writeUInt32BE(13, 8);
  buf.write('IHDR', 12, 'ascii');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
}

function makeTestJpeg(width = 1280, height = 720): Buffer {
  // Minimal SOI (FFD8) + SOF0 (FFC0, length 11) + EOI (FFD9)
  const buf = Buffer.alloc(17, 0);
  buf[0] = 0xff;
  buf[1] = 0xd8;
  buf[2] = 0xff;
  buf[3] = 0xc0;
  buf.writeUInt16BE(11, 4);
  buf[6] = 8; // precision
  buf.writeUInt16BE(height, 7);
  buf.writeUInt16BE(width, 9);
  buf[15] = 0xff;
  buf[16] = 0xd9;
  return buf;
}

describe('Phase 38: Thumbnail upload', () => {
  let channelRepo: InMemoryChannelRepository;
  let videoRepo: InMemoryVideoRepository;
  let workspaceRepo: InMemoryWorkspaceRepository;
  let auditRepo: InMemoryAuditLogRepository;
  let quotaStore: InMemoryQuotaStore;
  let quotaTracker: QuotaTrackerService;
  let cacheStore: InMemoryVideoCacheStore;

  const ownerId = '11111111-1111-4111-8111-111111111111';
  const viewerId = '22222222-2222-4222-8222-222222222222';
  let wsAId: string;
  let wsBId: string;
  let chAId: string;
  let publishedVideoId: string;
  let draftVideoId: string;

  let ownerToken: string;
  let viewerToken: string;

  beforeEach(async () => {
    channelRepo = new InMemoryChannelRepository();
    videoRepo = new InMemoryVideoRepository();
    workspaceRepo = new InMemoryWorkspaceRepository();
    auditRepo = new InMemoryAuditLogRepository();
    quotaStore = new InMemoryQuotaStore();
    quotaTracker = new QuotaTrackerService(quotaStore, workspaceRepo, channelRepo);
    cacheStore = new InMemoryVideoCacheStore();

    const wsA = await workspaceRepo.createWorkspace({
      name: 'Thumbnail Studio',
      slug: 'thumb-studio',
      ownerId,
      tier: SubscriptionTier.PRO,
      members: [
        { userId: ownerId, role: UserRole.OWNER, joinedAt: new Date() },
        { userId: viewerId, role: UserRole.VIEWER, joinedAt: new Date() },
      ],
      quotaConfig: { dailyQuotaLimit: 10000, reservedUploadQuota: 6000, circuitBreakerPercent: 85 },
    });
    const wsB = await workspaceRepo.createWorkspace({
      name: 'Other Thumb Studio',
      slug: 'other-thumb-studio',
      ownerId,
      tier: SubscriptionTier.STARTER,
      members: [{ userId: ownerId, role: UserRole.OWNER, joinedAt: new Date() }],
      quotaConfig: { dailyQuotaLimit: 10000, reservedUploadQuota: 6000, circuitBreakerPercent: 85 },
    });
    wsAId = String(wsA._id);
    wsBId = String(wsB._id);

    const chA = await channelRepo.upsertConnectedChannel({
      workspaceId: wsAId,
      youtubeChannelId: 'UC1234567890123456789012',
      metadata: {
        title: 'Thumb Channel',
        description: '',
        subscriberCount: 10,
        videoCount: 1,
        viewCount: 100,
        defaultLanguage: 'en',
      },
      quotaBudget: {
        allocatedDailyUnits: 10000,
        usedTodayUnits: 0,
        lastResetDatePst: '2026-12-01',
      },
      credentials: {
        accessTokenEncrypted: { iv: 'iv', ciphertext: 'ct', tag: 'tag', encryptedAt: new Date() },
        refreshTokenEncrypted: { iv: 'iv', ciphertext: 'ct', tag: 'tag', encryptedAt: new Date() },
        tokenExpiresAt: new Date(Date.now() + 3600_000),
        scopes: [...YOUTUBE_OAUTH_SCOPES],
      },
    });
    chAId = String(chA._id);

    const pub = await videoRepo.upsertSyncedVideo({
      workspaceId: wsAId,
      channelId: chAId,
      youtubeVideoId: 'ytThumb_001',
      status: VideoPipelineStatus.PUBLISHED,
      metadata: {
        title: 'Published Video',
        description: '',
        tags: [],
        categoryId: '27',
        privacyStatus: PrivacyStatus.PUBLIC,
        playlistIds: [],
      },
      assets: {},
      statistics: { viewCount: 10, likeCount: 2, commentCount: 0 },
      lastSyncedAt: new Date(),
    });
    publishedVideoId = String(pub._id);

    const draft = await videoRepo.createDraftVideo({
      workspaceId: wsAId,
      channelId: chAId,
      status: VideoPipelineStatus.ASSET_PREPARATION,
      metadata: {
        title: 'Draft Video',
        description: '',
        tags: [],
        categoryId: '27',
        privacyStatus: PrivacyStatus.PRIVATE,
        playlistIds: [],
      },
    });
    draftVideoId = String(draft._id);

    ownerToken = signAccessToken({
      sub: ownerId,
      email: 'owner@ytstudio.dev',
      role: UserRole.OWNER,
    });
    viewerToken = signAccessToken({
      sub: viewerId,
      email: 'viewer@ytstudio.dev',
      role: UserRole.VIEWER,
    });
  });

  function buildTestApp(fetchImpl: FetchLike) {
    const audit = new AuditService(auditRepo);
    const tokenService: IChannelTokenService = {
      async getValidAccessToken(): Promise<AccessTokenResolution> {
        return {
          accessToken: 'ya29.thumb-token',
          expiresAt: new Date(Date.now() + 3600_000),
          refreshed: false,
        };
      },
      async handleUpstreamAuthFailure(): Promise<never> {
        throw new Error('unexpected auth failure');
      },
      async revokeChannelTokens() {
        return { upstreamRevoked: true };
      },
    };

    const ytClient = new YouTubeClientService(tokenService, {
      fetchFn: fetchImpl,
      sleepFn: async () => {},
      quotaHook: quotaTracker,
    });
    const cacheSvc = new VideoCacheService(cacheStore);
    const chSync = new ChannelSyncService(channelRepo, ytClient, audit);
    const vidSync = new VideoSyncService({
      channelRepo,
      videoRepo,
      channelSync: chSync,
      ytClient,
      cache: cacheSvc,
      audit,
    });
    const vidUpload = new VideoUploadService({
      channelRepo,
      videoRepo,
      ytClient,
      videoCache: cacheSvc,
      audit,
    });
    const vidMeta = new VideoMetadataService({
      channelRepo,
      videoRepo,
      ytClient,
      videoCache: cacheSvc,
      audit,
    });
    const vidThumb = new VideoThumbnailService({
      videoRepo,
      ytClient,
      videoCache: cacheSvc,
      audit,
    });

    const controller = new VideoController(vidSync, vidUpload, vidMeta, vidThumb);
    const guard = createRequireWorkspaceMember(workspaceRepo);

    const app = express();
    app.use(express.json({ limit: '3mb' }));
    app.use(requestIdMiddleware);
    app.use('/api/v1/videos', createVideoRouter(controller, guard));
    app.use(errorMiddleware);

    return { app, cacheSvc };
  }

  it('validates PNG/JPEG signatures, extracts dimensions, and rejects oversized or malformed images', () => {
    const pngInfo = inspectThumbnailImage(makeTestPng(1280, 720), 'image/png');
    expect(pngInfo.mimeType).toBe('image/png');
    expect(pngInfo.width).toBe(1280);
    expect(pngInfo.height).toBe(720);

    const jpegInfo = inspectThumbnailImage(makeTestJpeg(1920, 1080), 'image/jpeg');
    expect(jpegInfo.mimeType).toBe('image/jpeg');
    expect(jpegInfo.width).toBe(1920);
    expect(jpegInfo.height).toBe(1080);

    expect(() => inspectThumbnailImage(Buffer.from('not an image'), 'image/png')).toThrow(
      /valid JPEG or PNG/,
    );
    expect(() => inspectThumbnailImage(makeTestPng(), 'image/jpeg')).toThrow(/signature/);

    const oversized = Buffer.alloc(YOUTUBE_THUMBNAIL_MAX_BYTES + 1, 0);
    expect(() => inspectThumbnailImage(oversized)).toThrow(/2 MiB/);
  });

  it('uploads raw binary PNG thumbnail to YouTube thumbnails.set (50 units), updates assets + cache, and logs audit', async () => {
    let youtubeCalls = 0;

    const mockFetch: FetchLike = async (url, init) => {
      const parsed = new URL(String(url));
      if (parsed.pathname.endsWith('/thumbnails/set') && init?.method === 'POST') {
        youtubeCalls += 1;
        expect(parsed.searchParams.get('videoId')).toBe('ytThumb_001');
        expect(parsed.searchParams.get('uploadType')).toBe('media');
        const headers = new Headers(init.headers);
        expect(headers.get('content-type')).toBe('image/png');
        return new Response(
          JSON.stringify({
            etag: 'etag-thumb-38',
            items: [
              {
                default: { url: 'https://i.ytimg.com/vi/ytThumb_001/default.jpg' },
                high: { url: 'https://i.ytimg.com/vi/ytThumb_001/hqdefault.jpg' },
                maxres: { url: 'https://i.ytimg.com/vi/ytThumb_001/maxresdefault.jpg' },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    };

    const { app, cacheSvc } = buildTestApp(mockFetch);

    // Oversized upload must be rejected pre-flight without touching YouTube or quota
    const tooBig = Buffer.concat([makeTestPng(), Buffer.alloc(YOUTUBE_THUMBNAIL_MAX_BYTES)]);
    await request(app)
      .put(`/api/v1/videos/${publishedVideoId}/thumbnail`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', wsAId)
      .set('Content-Type', 'image/png')
      .send(tooBig)
      .expect(400);
    expect(youtubeCalls).toBe(0);

    // Valid raw PNG binary upload
    const res = await request(app)
      .put(`/api/v1/videos/${publishedVideoId}/thumbnail`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', wsAId)
      .set('Content-Type', 'image/png')
      .set('x-thumbnail-storage-key', 'thumbs/wsA/ytThumb_001.png')
      .send(makeTestPng(1280, 720))
      .expect(200);

    expect(res.body.data.syncedToYouTube).toBe(true);
    expect(res.body.data.quotaUnitsCharged).toBe(QuotaConstants.COST_MUTATION);
    expect(res.body.data.thumbnailUrl).toBe(
      'https://i.ytimg.com/vi/ytThumb_001/maxresdefault.jpg',
    );
    expect(res.body.data.dimensions).toEqual({ width: 1280, height: 720 });
    expect(res.body.data.video.assets.thumbnailStorageKey).toBe(
      'thumbs/wsA/ytThumb_001.png',
    );

    const quota = await quotaTracker.getWorkspaceQuotaStatus(wsAId);
    expect(quota.usedUnits).toBe(QuotaConstants.COST_MUTATION);

    const cached = await cacheSvc.getById(wsAId, publishedVideoId);
    expect((cached?.['assets'] as Record<string, unknown>)?.['thumbnailUrl']).toBe(
      'https://i.ytimg.com/vi/ytThumb_001/maxresdefault.jpg',
    );

    const thumbAudit = auditRepo.entries.find(
      (entry) =>
        entry.targetType === AuditTarget.VIDEO &&
        entry.action === AuditAction.UPDATE &&
        entry.metadata?.['event'] === 'VIDEO_THUMBNAIL_UPDATED',
    );
    expect(thumbAudit).toBeDefined();
  });

  it('supports JSON base64 draft thumbnail staging (0 quota), enforces RBAC, and isolates workspaces', async () => {
    let youtubeCalls = 0;
    const { app } = buildTestApp(async () => {
      youtubeCalls += 1;
      return new Response('{}', { status: 200 });
    });

    // Draft lacks youtubeVideoId -> stages storage key cleanly without calling YouTube
    const draftRes = await request(app)
      .put(`/api/v1/videos/${draftVideoId}/thumbnail`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', wsAId)
      .send({
        dataBase64: makeTestJpeg(1280, 720).toString('base64'),
        mimeType: 'image/jpeg',
        thumbnailStorageKey: 'thumbs/wsA/draft-v1.jpg',
      })
      .expect(200);

    expect(draftRes.body.data.syncedToYouTube).toBe(false);
    expect(draftRes.body.data.quotaUnitsCharged).toBe(0);
    expect(draftRes.body.data.thumbnailStorageKey).toBe('thumbs/wsA/draft-v1.jpg');
    expect(youtubeCalls).toBe(0);

    // VIEWER cannot upload thumbnails
    await request(app)
      .put(`/api/v1/videos/${publishedVideoId}/thumbnail`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', wsAId)
      .set('Content-Type', 'image/png')
      .send(makeTestPng())
      .expect(403);

    // Cross-workspace access returns 404
    await request(app)
      .put(`/api/v1/videos/${publishedVideoId}/thumbnail`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', wsBId)
      .set('Content-Type', 'image/png')
      .send(makeTestPng())
      .expect(404);
  });
});
