import { describe, it, expect, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import {
  AuditAction,
  AuditTarget,
  PrivacyStatus,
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
  DEFAULT_VIDEO_CACHE_TTL_SECONDS,
  InMemoryVideoCacheStore,
  RedisVideoCacheStore,
  VideoCacheService,
  buildVideoCacheKey,
  type RedisVideoCacheClientLike,
} from '../services/video-cache.service.js';
import {
  VideoSyncService,
  chunkArray,
  parseIso8601DurationSeconds,
} from '../services/video-sync.service.js';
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

  public async findByWorkspaceAndYoutubeId(
    workspaceId: string,
    youtubeChannelId: string,
  ): Promise<IChannelDocument | null> {
    return (
      this.channels.find(
        (c) =>
          c.workspaceId === workspaceId &&
          c.youtubeChannelId === youtubeChannelId &&
          !c.isDeleted,
      ) ?? null
    );
  }

  public async listByWorkspace(
    workspaceId: string,
    includeInactive = true,
  ): Promise<IChannelDocument[]> {
    return this.channels.filter(
      (c) => c.workspaceId === workspaceId && !c.isDeleted && (includeInactive || c.isActive),
    );
  }

  public async upsertConnectedChannel(
    data: UpsertConnectedChannelRecord,
  ): Promise<IChannelDocument> {
    const doc = new ChannelModel(data);
    this.channels.push(doc);
    return doc;
  }

  public async updateChannelSettings(
    workspaceId: string,
    channelId: string,
    patch: ChannelSettingsPatch,
  ): Promise<IChannelDocument | null> {
    const channel = await this.findByIdInWorkspace(workspaceId, channelId);
    if (!channel) return null;
    if (patch.isActive !== undefined) channel.isActive = patch.isActive;
    return channel;
  }

  public async updateChannelCredentials(): Promise<IChannelDocument | null> {
    return null;
  }

  public async markChannelAuthError(): Promise<IChannelDocument | null> {
    return null;
  }

  public async updateSyncState(
    workspaceId: string,
    channelId: string,
    patch: ChannelSyncStatePatch,
  ): Promise<IChannelDocument | null> {
    const channel = await this.findByIdInWorkspace(workspaceId, channelId);
    if (!channel) return null;
    channel.syncStatus = patch.syncStatus;
    if (patch.lastSyncedAt !== undefined) channel.lastSyncedAt = patch.lastSyncedAt;
    if (patch.uploadsPlaylistId !== undefined) channel.uploadsPlaylistId = patch.uploadsPlaylistId;
    if (patch.metadata !== undefined) channel.metadata = patch.metadata;
    channel.updatedAt = new Date();
    return channel;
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
  public findByIdReads = 0;

  public async findByIdInWorkspace(
    workspaceId: string,
    videoId: string,
  ): Promise<IVideoDocument | null> {
    this.findByIdReads += 1;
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
    workspaceId: string,
    filter: ListVideosFilter = {},
  ): Promise<PaginatedResult<IVideoDocument>> {
    const searchLower = filter.search?.trim().toLowerCase();
    const filtered = this.videos.filter((v) => {
      if (v.workspaceId !== workspaceId || v.isDeleted) return false;
      if (filter.channelId && v.channelId !== filter.channelId) return false;
      if (filter.status && v.status !== filter.status) return false;
      if (filter.privacyStatus && v.metadata.privacyStatus !== filter.privacyStatus) return false;
      if (searchLower && !v.metadata.title.toLowerCase().includes(searchLower)) return false;
      return true;
    });

    filtered.sort((a, b) => {
      const timeA = a.publishedAt?.getTime() ?? a.createdAt.getTime();
      const timeB = b.publishedAt?.getTime() ?? b.createdAt.getTime();
      return timeB - timeA;
    });

    const page = filter.page ?? 1;
    const limit = filter.limit ?? 20;
    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const start = (page - 1) * limit;

    return {
      data: filtered.slice(start, start + limit),
      total,
      page,
      limit,
      totalPages,
    };
  }

  public async listScheduledByWorkspace(): Promise<PaginatedResult<IVideoDocument>> {
    return { data: [], total: 0, page: 1, limit: 20, totalPages: 1 };
  }

  public async findDueScheduledVideos(): Promise<IVideoDocument[]> {
    return [];
  }

  public async createDraftVideo(data: CreateDraftVideoRecord): Promise<IVideoDocument> {
    const doc = new VideoModel({ ...data, createdAt: new Date(), updatedAt: new Date() });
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
    if (patch.uploadProgressPercent !== undefined) {
      existing.uploadProgressPercent = patch.uploadProgressPercent;
    }
    if (patch.resumableUpload !== undefined) existing.resumableUpload = patch.resumableUpload;
    return existing;
  }

  public async upsertSyncedVideo(data: UpsertSyncedVideoRecord): Promise<IVideoDocument> {
    const existing = this.videos.find(
      (v) =>
        v.channelId === data.channelId &&
        v.youtubeVideoId === data.youtubeVideoId &&
        !v.isDeleted,
    );

    if (existing) {
      existing.workspaceId = data.workspaceId;
      existing.status = data.status;
      existing.metadata = {
        ...data.metadata,
        playlistIds:
          data.metadata.playlistIds.length > 0
            ? data.metadata.playlistIds
            : existing.metadata.playlistIds,
      };
      existing.assets = { ...existing.assets, ...data.assets };
      existing.statistics = data.statistics;
      existing.publishedAt = data.publishedAt ?? existing.publishedAt;
      existing.etag = data.etag;
      existing.lastSyncedAt = data.lastSyncedAt;
      existing.uploadProgressPercent = 100;
      existing.updatedAt = new Date();
      return existing;
    }

    const doc = new VideoModel({
      workspaceId: data.workspaceId,
      channelId: data.channelId,
      youtubeVideoId: data.youtubeVideoId,
      status: data.status,
      metadata: data.metadata,
      assets: data.assets,
      statistics: data.statistics,
      uploadProgressPercent: 100,
      publishedAt: data.publishedAt,
      etag: data.etag,
      lastSyncedAt: data.lastSyncedAt,
      isDeleted: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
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

function makeYoutubeId(index: number): string {
  // Valid 11-char YouTube video IDs matching /^[a-zA-Z0-9_-]{11}$/
  return `ytVid_${String(index).padStart(5, '0')}`;
}

describe('Phase 34: Video sync + local cache', () => {
  let channelRepo: InMemoryChannelRepository;
  let videoRepo: InMemoryVideoRepository;
  let workspaceRepo: InMemoryWorkspaceRepository;
  let auditRepo: InMemoryAuditLogRepository;
  let quotaStore: InMemoryQuotaStore;
  let quotaTracker: QuotaTrackerService;
  let cacheStore: InMemoryVideoCacheStore;
  let nowMs: number;

  const ownerId = '11111111-1111-4111-8111-111111111111';
  const viewerId = '22222222-2222-4222-8222-222222222222';
  let wsAId: string;
  let wsBId: string;
  let chAId: string;
  const ytChAId = 'UC1234567890123456789012';

  let ownerToken: string;
  let viewerToken: string;

  beforeEach(async () => {
    nowMs = 1_750_000_000_000;
    channelRepo = new InMemoryChannelRepository();
    videoRepo = new InMemoryVideoRepository();
    workspaceRepo = new InMemoryWorkspaceRepository();
    auditRepo = new InMemoryAuditLogRepository();
    quotaStore = new InMemoryQuotaStore();
    quotaTracker = new QuotaTrackerService(quotaStore, workspaceRepo, channelRepo);
    cacheStore = new InMemoryVideoCacheStore(() => nowMs);

    const wsA = await workspaceRepo.createWorkspace({
      name: 'Workspace A',
      slug: 'workspace-a',
      ownerId,
      tier: SubscriptionTier.PRO,
      members: [
        { userId: ownerId, role: UserRole.OWNER, joinedAt: new Date() },
        { userId: viewerId, role: UserRole.VIEWER, joinedAt: new Date() },
      ],
      quotaConfig: { dailyQuotaLimit: 10000, reservedUploadQuota: 6000, circuitBreakerPercent: 85 },
    });
    const wsB = await workspaceRepo.createWorkspace({
      name: 'Workspace B',
      slug: 'workspace-b',
      ownerId,
      tier: SubscriptionTier.STARTER,
      members: [{ userId: ownerId, role: UserRole.OWNER, joinedAt: new Date() }],
      quotaConfig: { dailyQuotaLimit: 10000, reservedUploadQuota: 6000, circuitBreakerPercent: 85 },
    });
    wsAId = String(wsA._id);
    wsBId = String(wsB._id);

    const chA = await channelRepo.upsertConnectedChannel({
      workspaceId: wsAId,
      youtubeChannelId: ytChAId,
      uploadsPlaylistId: 'UU1234567890123456789012',
      metadata: {
        title: 'Channel Alpha',
        description: 'Alpha channel',
        subscriberCount: 100,
        videoCount: 53,
        viewCount: 1000,
        defaultLanguage: 'en',
      },
      quotaBudget: {
        allocatedDailyUnits: 10000,
        usedTodayUnits: 0,
        lastResetDatePst: '2026-11-30',
      },
      credentials: {
        accessTokenEncrypted: { iv: 'iv', ciphertext: 'ct', tag: 'tag', encryptedAt: new Date() },
        refreshTokenEncrypted: { iv: 'iv', ciphertext: 'ct', tag: 'tag', encryptedAt: new Date() },
        tokenExpiresAt: new Date(Date.now() + 3600_000),
        scopes: [...YOUTUBE_OAUTH_SCOPES],
      },
    });
    chAId = String(chA._id);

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
          accessToken: 'ya29.valid-test-token',
          expiresAt: new Date(Date.now() + 3600_000),
          refreshed: false,
        };
      },
      async handleUpstreamAuthFailure(): Promise<never> {
        throw new Error('unexpected upstream auth failure');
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
    const chSync = new ChannelSyncService(channelRepo, ytClient, audit);
    const cacheSvc = new VideoCacheService(cacheStore, DEFAULT_VIDEO_CACHE_TTL_SECONDS);
    const vidSync = new VideoSyncService({
      channelRepo,
      videoRepo,
      channelSync: chSync,
      ytClient,
      cache: cacheSvc,
      audit,
    });

    const controller = new VideoController(vidSync);
    const guard = createRequireWorkspaceMember(workspaceRepo);

    const app = express();
    app.use(express.json());
    app.use(requestIdMiddleware);
    app.use('/api/v1/videos', createVideoRouter(controller, guard));
    app.use(errorMiddleware);

    return { app, cacheSvc, vidSync };
  }

  it('parses ISO-8601 durations and chunks batch sizes accurately', () => {
    expect(parseIso8601DurationSeconds('PT1H2M30S')).toBe(3750);
    expect(parseIso8601DurationSeconds('P1DT12H')).toBe(129600);
    expect(parseIso8601DurationSeconds('PT45S')).toBe(45);
    expect(parseIso8601DurationSeconds('PT15M')).toBe(900);
    expect(parseIso8601DurationSeconds(undefined)).toBeUndefined();
    expect(parseIso8601DurationSeconds('invalid')).toBeUndefined();

    const chunks = chunkArray(
      Array.from({ length: 105 }, (_, i) => i),
      50,
    );
    expect(chunks).toHaveLength(3);
    expect(chunks[0]).toHaveLength(50);
    expect(chunks[1]).toHaveLength(50);
    expect(chunks[2]).toHaveLength(5);
  });

  it('discovers >50 uploads via channel sync, batches videos.list into 50-ID chunks, normalizes metadata, and records audit + quota', async () => {
    const allIds = Array.from({ length: 53 }, (_, i) => makeYoutubeId(i + 1));
    const batchSizes: number[] = [];

    const mockFetch: FetchLike = async (url) => {
      const parsed = new URL(url);
      if (parsed.pathname.endsWith('/channels')) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: ytChAId,
                snippet: { title: 'Channel Alpha', description: 'Updated', defaultLanguage: 'en' },
                statistics: { subscriberCount: '120', videoCount: '53', viewCount: '2000' },
                contentDetails: { relatedPlaylists: { uploads: 'UU1234567890123456789012' } },
              },
            ],
          }),
          { status: 200 },
        );
      }

      if (parsed.pathname.endsWith('/playlistItems')) {
        const pageToken = parsed.searchParams.get('pageToken');
        const slice = pageToken === 'p2' ? allIds.slice(50) : allIds.slice(0, 50);
        return new Response(
          JSON.stringify({
            ...(pageToken ? {} : { nextPageToken: 'p2' }),
            pageInfo: { totalResults: allIds.length },
            items: slice.map((id, idx) => ({
              id: `pl-${id}`,
              snippet: {
                title: `Title ${id}`,
                description: 'Uploaded video',
                publishedAt: '2026-11-29T12:00:00Z',
                position: idx,
              },
              contentDetails: {
                videoId: id,
                videoPublishedAt: '2026-11-29T12:00:00Z',
              },
            })),
          }),
          { status: 200 },
        );
      }

      if (parsed.pathname.endsWith('/videos')) {
        const ids = (parsed.searchParams.get('id') ?? '').split(',').filter(Boolean);
        batchSizes.push(ids.length);
        // Simulate 1 missing video (e.g. deleted from YouTube)
        const returnedIds = ids.filter((id) => id !== allIds[52]);
        return new Response(
          JSON.stringify({
            items: returnedIds.map((id, idx) => ({
              id,
              etag: `etag-${id}`,
              snippet: {
                title: `Synced ${id}`,
                description: `Description for ${id}`,
                publishedAt: '2026-11-29T12:00:00Z',
                tags: ['tech', 'automation'],
                categoryId: '28',
                thumbnails: { high: { url: `https://i.ytimg.com/vi/${id}/hqdefault.jpg` } },
              },
              contentDetails: {
                duration: idx % 2 === 0 ? 'PT12M30S' : 'PT45S',
                definition: 'hd',
              },
              status: {
                privacyStatus: id === allIds[0] ? 'private' : 'public',
                ...(id === allIds[0]
                  ? { publishAt: '2027-05-01T15:00:00.000Z' }
                  : {}),
              },
              statistics: {
                viewCount: '1500',
                likeCount: '120',
                commentCount: '14',
              },
            })),
          }),
          { status: 200 },
        );
      }

      return new Response('{}', { status: 404 });
    };

    const { app } = buildTestApp(mockFetch);

    const res = await request(app)
      .post('/api/v1/videos/sync')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', wsAId)
      .send({ channelId: chAId })
      .expect(200);

    expect(res.body.success).toBe(true);
    expect(batchSizes).toEqual([50, 3]);
    expect(res.body.data.syncedCount).toBe(52);
    expect(res.body.data.batchesFetched).toBe(2);
    expect(res.body.data.missingVideoIds).toEqual([allIds[52]]);
    // 1 channels.list + 2 playlistItems.list + 2 videos.list = 5 units
    expect(res.body.data.quotaUnitsEstimated).toBe(5);
    expect(videoRepo.videos).toHaveLength(52);

    const scheduledVideo = videoRepo.videos.find((v) => v.youtubeVideoId === allIds[0]);
    expect(scheduledVideo?.status).toBe(VideoPipelineStatus.SCHEDULED);
    expect(scheduledVideo?.assets.durationSeconds).toBe(750);
    expect(scheduledVideo?.assets.resolution).toBe('HD');
    expect(scheduledVideo?.statistics.viewCount).toBe(1500);
    expect(scheduledVideo?.metadata.tags).toEqual(['tech', 'automation']);

    const syncAudit = auditRepo.entries.find(
      (log) =>
        log.targetType === AuditTarget.VIDEO &&
        log.action === AuditAction.UPDATE &&
        log.metadata?.['event'] === 'VIDEOS_SYNCED',
    );
    expect(syncAudit).toBeDefined();
  });

  it('serves cache-first reads from cache:video:{videoId}, expires after 1h TTL, supports ?refresh=true, and is idempotent on re-sync', async () => {
    const ytId = makeYoutubeId(9);
    let viewCountRemote = '250';
    let youtubeCalls = 0;

    const mockFetch: FetchLike = async (url) => {
      const parsed = new URL(url);
      if (parsed.pathname.endsWith('/videos')) {
        youtubeCalls += 1;
        return new Response(
          JSON.stringify({
            items: [
              {
                id: ytId,
                etag: `etag-v-${youtubeCalls}`,
                snippet: {
                  title: `Cached Video ${youtubeCalls}`,
                  description: 'Body',
                  publishedAt: '2026-11-29T10:00:00Z',
                  tags: ['cache', 'test'],
                  categoryId: '27',
                },
                contentDetails: { duration: 'PT3M20S', definition: 'hd' },
                status: { privacyStatus: 'public' },
                statistics: { viewCount: viewCountRemote, likeCount: '25', commentCount: '3' },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response('{}', { status: 404 });
    };

    const { app } = buildTestApp(mockFetch);

    // Sync explicit videoId
    const syncRes = await request(app)
      .post('/api/v1/videos/sync')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', wsAId)
      .send({ channelId: chAId, videoIds: [ytId] })
      .expect(200);

    const videoId = syncRes.body.data.videos[0].id as string;
    expect(youtubeCalls).toBe(1);

    // 1) Cache hit immediately after sync without touching VideoRepository
    const readsBefore = videoRepo.findByIdReads;
    const hitRes = await request(app)
      .get(`/api/v1/videos/${videoId}`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', wsAId)
      .expect(200);

    expect(hitRes.body.data.cacheHit).toBe(true);
    expect(hitRes.body.data.video.metadata.title).toBe('Cached Video 1');
    expect(videoRepo.findByIdReads).toBe(readsBefore);

    // 2) Advance simulated time past 1h TTL -> forces DB reload (cacheHit: false)
    nowMs += DEFAULT_VIDEO_CACHE_TTL_SECONDS * 1000 + 1;
    const missRes = await request(app)
      .get(`/api/v1/videos/${videoId}`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', wsAId)
      .expect(200);

    expect(missRes.body.data.cacheHit).toBe(false);
    expect(videoRepo.findByIdReads).toBe(readsBefore + 1);

    // Subsequent request is a cache hit again
    const warmHitRes = await request(app)
      .get(`/api/v1/videos/${videoId}`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', wsAId)
      .expect(200);
    expect(warmHitRes.body.data.cacheHit).toBe(true);

    // 3) ?refresh=true hits YouTube Data API, updates DB and cache
    viewCountRemote = '999';
    const refreshRes = await request(app)
      .get(`/api/v1/videos/${videoId}?refresh=true`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', wsAId)
      .expect(200);

    expect(refreshRes.body.data.cacheHit).toBe(false);
    expect(refreshRes.body.data.refreshedFromYouTube).toBe(true);
    expect(refreshRes.body.data.video.statistics.viewCount).toBe(999);
    expect(youtubeCalls).toBe(2);

    // Re-sync is idempotent (updates existing document rather than duplicating)
    viewCountRemote = '1200';
    await request(app)
      .post('/api/v1/videos/sync')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', wsAId)
      .send({ channelId: chAId, videoIds: [ytId] })
      .expect(200);
    expect(videoRepo.videos).toHaveLength(1);
    expect(videoRepo.videos[0]?.statistics.viewCount).toBe(1200);
  });

  it('enforces RBAC, workspace tenant isolation, and RedisVideoCacheStore TTL contract', async () => {
    const redisStoreMap = new Map<string, { value: string; ttl: number }>();
    const mockRedis: RedisVideoCacheClientLike = {
      async get(key: string) {
        return redisStoreMap.get(key)?.value ?? null;
      },
      async setex(key: string, seconds: number, value: string) {
        redisStoreMap.set(key, { value, ttl: seconds });
        return 'OK';
      },
      async del(...keys: string[]) {
        for (const k of keys) {
          redisStoreMap.delete(k);
        }
        return keys.length;
      },
    };
    const redisCache = new VideoCacheService(
      new RedisVideoCacheStore(mockRedis),
      DEFAULT_VIDEO_CACHE_TTL_SECONDS,
    );
    await redisCache.setVideo({ id: 'vid-1', workspaceId: wsAId, youtubeVideoId: 'abc123def45' });
    expect(redisStoreMap.get(buildVideoCacheKey('vid-1'))?.ttl).toBe(3600);
    expect(await redisCache.getById(wsBId, 'vid-1')).toBeNull();
    await redisCache.invalidateVideo(wsAId, 'vid-1', 'abc123def45');
    expect(redisStoreMap.size).toBe(0);

    const ytId = makeYoutubeId(77);
    const { app } = buildTestApp(async () =>
      new Response(
        JSON.stringify({
          items: [
            {
              id: ytId,
              snippet: { title: 'RBAC Video', description: 'Check', categoryId: '27' },
              contentDetails: { duration: 'PT1M', definition: 'sd' },
              status: { privacyStatus: 'unlisted' },
              statistics: { viewCount: '10', likeCount: '1', commentCount: '0' },
            },
          ],
        }),
        { status: 200 },
      ),
    );

    // VIEWER cannot trigger video sync (requires VIDEO_WRITE)
    await request(app)
      .post('/api/v1/videos/sync')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', wsAId)
      .send({ channelId: chAId, videoIds: [ytId] })
      .expect(403);

    // Owner syncs video into Workspace A
    const syncRes = await request(app)
      .post('/api/v1/videos/sync')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', wsAId)
      .send({ channelId: chAId, videoIds: [ytId] })
      .expect(200);
    const syncedId = syncRes.body.data.videos[0].id as string;

    // Cross-workspace read returns 404 even with populated cache
    await request(app)
      .get(`/api/v1/videos/${syncedId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', wsBId)
      .expect(404);

    // List endpoint filters by privacyStatus & search
    const listRes = await request(app)
      .get('/api/v1/videos?privacyStatus=unlisted&search=RBAC')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', wsAId)
      .expect(200);

    expect(listRes.body.data).toHaveLength(1);
    expect(listRes.body.data[0].metadata.privacyStatus).toBe(PrivacyStatus.UNLISTED);
    expect(listRes.body.meta.pagination.total).toBe(1);
  });
});
