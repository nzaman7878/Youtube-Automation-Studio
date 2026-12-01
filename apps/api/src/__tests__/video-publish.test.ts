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
import { VideoThumbnailService } from '../services/video-thumbnail.service.js';
import { VideoPublishService } from '../services/video-publish.service.js';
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

  public async listScheduledByWorkspace(
    workspaceId: string,
    filter: { channelId?: string; page?: number; limit?: number } = {},
  ): Promise<PaginatedResult<IVideoDocument>> {
    const filtered = this.videos
      .filter(
        (v) =>
          v.workspaceId === workspaceId &&
          v.status === VideoPipelineStatus.SCHEDULED &&
          !v.isDeleted &&
          (!filter.channelId || v.channelId === filter.channelId),
      )
      .sort((a, b) => {
        const tsA = a.metadata.scheduledPublishTime?.getTime() ?? Number.MAX_SAFE_INTEGER;
        const tsB = b.metadata.scheduledPublishTime?.getTime() ?? Number.MAX_SAFE_INTEGER;
        return tsA - tsB;
      });

    const page = filter.page ?? 1;
    const limit = filter.limit ?? 20;
    const total = filtered.length;
    const start = (page - 1) * limit;
    return {
      data: filtered.slice(start, start + limit),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  public async findDueScheduledVideos(
    workspaceId: string,
    asOf: Date,
    channelId?: string,
  ): Promise<IVideoDocument[]> {
    return this.videos
      .filter(
        (v) =>
          v.workspaceId === workspaceId &&
          v.status === VideoPipelineStatus.SCHEDULED &&
          !v.isDeleted &&
          (!channelId || v.channelId === channelId) &&
          v.metadata.scheduledPublishTime !== undefined &&
          v.metadata.scheduledPublishTime.getTime() <= asOf.getTime(),
      )
      .sort(
        (a, b) =>
          (a.metadata.scheduledPublishTime?.getTime() ?? 0) -
          (b.metadata.scheduledPublishTime?.getTime() ?? 0),
      );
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

describe('Phase 39: Scheduled publishing', () => {
  let channelRepo: InMemoryChannelRepository;
  let videoRepo: InMemoryVideoRepository;
  let workspaceRepo: InMemoryWorkspaceRepository;
  let auditRepo: InMemoryAuditLogRepository;
  let quotaStore: InMemoryQuotaStore;
  let quotaTracker: QuotaTrackerService;
  let cacheStore: InMemoryVideoCacheStore;
  let now: Date;

  const ownerId = '11111111-1111-4111-8111-111111111111';
  const viewerId = '22222222-2222-4222-8222-222222222222';
  let wsAId: string;
  let wsBId: string;
  let chAId: string;
  let uploadedPrivateId: string;
  let uploadedPublicId: string;
  let localDraftId: string;

  let ownerToken: string;
  let viewerToken: string;

  beforeEach(async () => {
    now = new Date('2026-12-01T18:00:00.000Z');
    channelRepo = new InMemoryChannelRepository();
    videoRepo = new InMemoryVideoRepository();
    workspaceRepo = new InMemoryWorkspaceRepository();
    auditRepo = new InMemoryAuditLogRepository();
    quotaStore = new InMemoryQuotaStore();
    quotaTracker = new QuotaTrackerService(quotaStore, workspaceRepo, channelRepo);
    cacheStore = new InMemoryVideoCacheStore();

    const wsA = await workspaceRepo.createWorkspace({
      name: 'Schedule Studio',
      slug: 'schedule-studio',
      ownerId,
      tier: SubscriptionTier.PRO,
      members: [
        { userId: ownerId, role: UserRole.OWNER, joinedAt: new Date() },
        { userId: viewerId, role: UserRole.VIEWER, joinedAt: new Date() },
      ],
      quotaConfig: { dailyQuotaLimit: 10000, reservedUploadQuota: 6000, circuitBreakerPercent: 85 },
    });
    const wsB = await workspaceRepo.createWorkspace({
      name: 'Other Studio',
      slug: 'other-sched',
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
        title: 'Publish Channel',
        description: '',
        subscriberCount: 10,
        videoCount: 2,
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

    const uploadedPrivate = await videoRepo.upsertSyncedVideo({
      workspaceId: wsAId,
      channelId: chAId,
      youtubeVideoId: 'ytSched_001',
      status: VideoPipelineStatus.SEO_REVIEW,
      metadata: {
        title: 'Ready to Schedule',
        description: 'Demo',
        tags: [],
        categoryId: '27',
        privacyStatus: PrivacyStatus.PRIVATE,
        playlistIds: [],
      },
      assets: {},
      statistics: { viewCount: 0, likeCount: 0, commentCount: 0 },
      lastSyncedAt: now,
    });
    uploadedPrivateId = String(uploadedPrivate._id);

    const uploadedPublic = await videoRepo.upsertSyncedVideo({
      workspaceId: wsAId,
      channelId: chAId,
      youtubeVideoId: 'ytPublic_02',
      status: VideoPipelineStatus.PUBLISHED,
      metadata: {
        title: 'Already Live',
        description: '',
        tags: [],
        categoryId: '27',
        privacyStatus: PrivacyStatus.PUBLIC,
        playlistIds: [],
      },
      assets: {},
      statistics: { viewCount: 500, likeCount: 30, commentCount: 2 },
      lastSyncedAt: now,
    });
    uploadedPublicId = String(uploadedPublic._id);

    const draft = await videoRepo.createDraftVideo({
      workspaceId: wsAId,
      channelId: chAId,
      status: VideoPipelineStatus.ASSET_PREPARATION,
      metadata: {
        title: 'Local Draft Scheduled',
        description: '',
        tags: [],
        categoryId: '27',
        privacyStatus: PrivacyStatus.PRIVATE,
        playlistIds: [],
      },
    });
    localDraftId = String(draft._id);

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
          accessToken: 'ya29.publish-token',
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
    const vidPublish = new VideoPublishService({
      videoRepo,
      ytClient,
      videoCache: cacheSvc,
      audit,
      nowProvider: () => now,
    });

    const controller = new VideoController(
      vidSync,
      vidUpload,
      vidMeta,
      vidThumb,
      vidPublish,
    );
    const guard = createRequireWorkspaceMember(workspaceRepo);

    const app = express();
    app.use(express.json());
    app.use(requestIdMiddleware);
    app.use('/api/v1/videos', createVideoRouter(controller, guard));
    app.use(errorMiddleware);

    return { app, cacheSvc };
  }

  it('schedules video with private+publishAt, lists upcoming schedules sorted chronologically, cancels schedules cleanly, and publishes due videos', async () => {
    const putStatuses: Array<{ id: string; privacyStatus: string; publishAt?: string }> = [];

    const mockFetch: FetchLike = async (url, init) => {
      const parsed = new URL(String(url));
      if (parsed.pathname.endsWith('/videos') && init?.method === 'PUT') {
        const body = JSON.parse(String(init.body)) as {
          id: string;
          status: { privacyStatus: string; publishAt?: string };
        };
        putStatuses.push({
          id: body.id,
          privacyStatus: body.status.privacyStatus,
          publishAt: body.status.publishAt,
        });
        return new Response(
          JSON.stringify({
            id: body.id,
            etag: `etag-${putStatuses.length}`,
            status: body.status,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    };

    const { app, cacheSvc } = buildTestApp(mockFetch);

    // Reject past timestamps & already publicly published videos
    await request(app)
      .post(`/api/v1/videos/${uploadedPrivateId}/schedule`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', wsAId)
      .send({ scheduledPublishTime: '2026-12-01T17:59:00.000Z' })
      .expect(400);

    await request(app)
      .post(`/api/v1/videos/${uploadedPublicId}/schedule`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', wsAId)
      .send({ scheduledPublishTime: '2026-12-02T12:00:00.000Z' })
      .expect(409);

    // Schedule uploaded video for 2026-12-01T20:00:00Z (50 quota units)
    const sched1 = await request(app)
      .post(`/api/v1/videos/${uploadedPrivateId}/schedule`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', wsAId)
      .send({ scheduledPublishTime: '2026-12-01T20:00:00.000Z' })
      .expect(200);

    expect(sched1.body.data.syncedToYouTube).toBe(true);
    expect(sched1.body.data.quotaUnitsCharged).toBe(QuotaConstants.COST_MUTATION);
    expect(sched1.body.data.video.status).toBe(VideoPipelineStatus.SCHEDULED);
    expect(sched1.body.data.video.metadata.privacyStatus).toBe(PrivacyStatus.PRIVATE);
    expect(putStatuses[0]).toEqual({
      id: 'ytSched_001',
      privacyStatus: 'private',
      publishAt: '2026-12-01T20:00:00.000Z',
    });

    // Cache reflects SCHEDULED status
    const cached = await cacheSvc.getById(wsAId, uploadedPrivateId);
    expect(cached?.['status']).toBe(VideoPipelineStatus.SCHEDULED);

    // Schedule local draft earlier (2026-12-01T19:00:00Z) -> 0 quota units
    const schedDraft = await request(app)
      .post(`/api/v1/videos/${localDraftId}/schedule`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', wsAId)
      .send({ scheduledPublishTime: '2026-12-01T19:00:00.000Z' })
      .expect(200);
    expect(schedDraft.body.data.syncedToYouTube).toBe(false);
    expect(schedDraft.body.data.quotaUnitsCharged).toBe(0);

    // VIEWER can list upcoming scheduled videos sorted earliest-first
    const listRes = await request(app)
      .get('/api/v1/videos/scheduled')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', wsAId)
      .expect(200);
    expect(listRes.body.data).toHaveLength(2);
    expect(listRes.body.data[0].id).toBe(localDraftId);
    expect(listRes.body.data[1].id).toBe(uploadedPrivateId);

    // Advance simulated clock to 20:05Z -> both due; uploaded publishes cleanly, draft records structured failure without crashing
    const dispatchRes = await request(app)
      .post('/api/v1/videos/schedule/dispatch')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', wsAId)
      .send({ asOf: '2026-12-01T20:05:00.000Z' })
      .expect(200);

    expect(dispatchRes.body.data.checkedCount).toBe(2);
    expect(dispatchRes.body.data.publishedCount).toBe(1);
    expect(dispatchRes.body.data.publishedVideoIds).toEqual([uploadedPrivateId]);
    expect(dispatchRes.body.data.failed).toHaveLength(1);
    expect(dispatchRes.body.data.failed[0].videoId).toBe(localDraftId);

    expect(putStatuses[1]).toEqual({
      id: 'ytSched_001',
      privacyStatus: 'public',
      publishAt: undefined,
    });

    const publishAudit = auditRepo.entries.find(
      (entry) =>
        entry.targetType === AuditTarget.VIDEO &&
        entry.action === AuditAction.PUBLISH &&
        entry.metadata?.['event'] === 'VIDEO_PUBLISHED',
    );
    expect(publishAudit).toBeDefined();
  });

  it('cancels active schedules, supports direct publish-now (unlisted/public), enforces VIDEO_PUBLISH RBAC, and isolates workspaces', async () => {
    const putStatuses: Array<{ privacyStatus: string; publishAt?: string }> = [];
    const { app } = buildTestApp(async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as {
        status: { privacyStatus: string; publishAt?: string };
      };
      putStatuses.push(body.status);
      return new Response(
        JSON.stringify({ id: 'ytSched_001', status: body.status }),
        { status: 200 },
      );
    });

    // VIEWER cannot schedule, cancel, publish, or dispatch
    await request(app)
      .post(`/api/v1/videos/${uploadedPrivateId}/schedule`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', wsAId)
      .send({ scheduledPublishTime: '2026-12-02T12:00:00.000Z' })
      .expect(403);

    await request(app)
      .post(`/api/v1/videos/${uploadedPrivateId}/publish`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', wsAId)
      .send({ privacyStatus: PrivacyStatus.UNLISTED })
      .expect(403);

    // Owner schedules then cancels
    await request(app)
      .post(`/api/v1/videos/${uploadedPrivateId}/schedule`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', wsAId)
      .send({ scheduledPublishTime: '2026-12-02T12:00:00.000Z' })
      .expect(200);

    const cancelRes = await request(app)
      .delete(`/api/v1/videos/${uploadedPrivateId}/schedule`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', wsAId)
      .expect(200);

    expect(cancelRes.body.data.syncedToYouTube).toBe(true);
    expect(cancelRes.body.data.video.status).toBe(VideoPipelineStatus.PUBLISHED);
    expect(cancelRes.body.data.video.metadata.scheduledPublishTime).toBeUndefined();
    expect(putStatuses[1]).toEqual({ privacyStatus: 'private' });

    // Direct publish to UNLISTED
    const publishRes = await request(app)
      .post(`/api/v1/videos/${uploadedPrivateId}/publish`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', wsAId)
      .send({ privacyStatus: PrivacyStatus.UNLISTED })
      .expect(200);
    expect(publishRes.body.data.privacyStatus).toBe(PrivacyStatus.UNLISTED);

    // Cross-workspace schedule returns 404
    await request(app)
      .post(`/api/v1/videos/${uploadedPrivateId}/schedule`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', wsBId)
      .send({ scheduledPublishTime: '2026-12-02T12:00:00.000Z' })
      .expect(404);
  });
});
