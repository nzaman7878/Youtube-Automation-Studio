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

describe('Phase 37: Metadata update (title, desc, tags, category)', () => {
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
      name: 'Metadata Workspace',
      slug: 'metadata-ws',
      ownerId,
      tier: SubscriptionTier.PRO,
      members: [
        { userId: ownerId, role: UserRole.OWNER, joinedAt: new Date() },
        { userId: viewerId, role: UserRole.VIEWER, joinedAt: new Date() },
      ],
      quotaConfig: { dailyQuotaLimit: 10000, reservedUploadQuota: 6000, circuitBreakerPercent: 85 },
    });
    const wsB = await workspaceRepo.createWorkspace({
      name: 'Isolated Workspace',
      slug: 'isolated-ws',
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
        title: 'Metadata Channel',
        description: '',
        subscriberCount: 50,
        videoCount: 1,
        viewCount: 500,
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
      youtubeVideoId: 'ytMeta_0001',
      status: VideoPipelineStatus.PUBLISHED,
      metadata: {
        title: 'Original Title',
        description: 'Original SEO description preserved across partial updates.',
        tags: ['initial', 'youtube'],
        categoryId: '27',
        privacyStatus: PrivacyStatus.UNLISTED,
        playlistIds: ['PL_1'],
      },
      assets: {},
      statistics: { viewCount: 42, likeCount: 5, commentCount: 1 },
      etag: 'etag-old',
      lastSyncedAt: new Date(),
    });
    publishedVideoId = String(pub._id);

    const draft = await videoRepo.createDraftVideo({
      workspaceId: wsAId,
      channelId: chAId,
      status: VideoPipelineStatus.SEO_REVIEW,
      metadata: {
        title: 'Local Draft Title',
        description: 'Draft description',
        tags: ['draft'],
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
          accessToken: 'ya29.meta-token',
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

    const controller = new VideoController(vidSync, vidUpload, vidMeta);
    const guard = createRequireWorkspaceMember(workspaceRepo);

    const app = express();
    app.use(express.json());
    app.use(requestIdMiddleware);
    app.use('/api/v1/videos', createVideoRouter(controller, guard));
    app.use(errorMiddleware);

    return { app, cacheSvc };
  }

  it('merges partial metadata edits into full YouTube snippet/status PUT payloads, updates local DB + cache, and records audit diff', async () => {
    const putBodies: Array<{ part: string; body: Record<string, unknown> }> = [];

    const mockFetch: FetchLike = async (url, init) => {
      const parsed = new URL(String(url));
      if (parsed.pathname.endsWith('/videos') && init?.method === 'PUT') {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        putBodies.push({
          part: parsed.searchParams.get('part') ?? '',
          body,
        });
        const snippet = (body['snippet'] ?? {}) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            id: body['id'],
            etag: 'etag-updated-37',
            snippet: {
              title: snippet['title'],
              description: snippet['description'],
              tags: snippet['tags'],
              categoryId: snippet['categoryId'],
            },
            ...(body['status'] ? { status: body['status'] } : {}),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    };

    const { app, cacheSvc } = buildTestApp(mockFetch);

    // Warm stale cache entry prior to mutation
    await cacheSvc.setVideo({
      id: publishedVideoId,
      workspaceId: wsAId,
      youtubeVideoId: 'ytMeta_0001',
      metadata: { title: 'Original Title' },
    });

    // Update only title & categoryId -> service must merge existing description & tags
    const res1 = await request(app)
      .patch(`/api/v1/videos/${publishedVideoId}/metadata`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', wsAId)
      .send({
        title: 'Optimized High-CTR Title',
        categoryId: '28',
      })
      .expect(200);

    expect(res1.body.data.syncedToYouTube).toBe(true);
    expect(res1.body.data.quotaUnitsCharged).toBe(QuotaConstants.COST_MUTATION);
    expect(res1.body.data.changedFields).toEqual(['title', 'categoryId']);
    expect(res1.body.data.video.metadata.description).toBe(
      'Original SEO description preserved across partial updates.',
    );
    expect(res1.body.data.video.metadata.tags).toEqual(['initial', 'youtube']);
    expect(res1.body.data.video.etag).toBe('etag-updated-37');

    expect(putBodies[0]?.part).toBe('snippet');
    expect(putBodies[0]?.body['snippet']).toEqual({
      title: 'Optimized High-CTR Title',
      description: 'Original SEO description preserved across partial updates.',
      tags: ['initial', 'youtube'],
      categoryId: '28',
    });

    // Cached entry was re-warmed with updated title
    const cached = await cacheSvc.getById(wsAId, publishedVideoId);
    expect((cached?.['metadata'] as Record<string, unknown>)?.['title']).toBe(
      'Optimized High-CTR Title',
    );

    // Update description, tags, and privacyStatus -> sends part=snippet,status
    const res2 = await request(app)
      .patch(`/api/v1/videos/${publishedVideoId}/metadata`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', wsAId)
      .send({
        description: 'Fresh SEO breakdown',
        tags: ['seo', 'automation', 'seo'],
        privacyStatus: PrivacyStatus.PUBLIC,
      })
      .expect(200);

    expect(putBodies[1]?.part).toBe('snippet,status');
    expect(res2.body.data.video.metadata.tags).toEqual(['seo', 'automation']);
    expect(res2.body.data.video.metadata.privacyStatus).toBe(PrivacyStatus.PUBLIC);

    const quota = await quotaTracker.getWorkspaceQuotaStatus(wsAId);
    expect(quota.usedUnits).toBe(2 * QuotaConstants.COST_MUTATION);

    const metaAudit = auditRepo.entries.find(
      (entry) =>
        entry.targetType === AuditTarget.VIDEO &&
        entry.action === AuditAction.UPDATE &&
        entry.metadata?.['event'] === 'VIDEO_METADATA_UPDATED',
    );
    expect(metaAudit?.previousState).toMatchObject({ title: 'Original Title' });
  });

  it('updates local drafts without consuming YouTube quota and supports /videos/categories lookup', async () => {
    let youtubePutCalls = 0;

    const mockFetch: FetchLike = async (url, init) => {
      const parsed = new URL(String(url));
      if (parsed.pathname.endsWith('/videos') && init?.method === 'PUT') {
        youtubePutCalls += 1;
      }
      if (parsed.pathname.endsWith('/videoCategories')) {
        return new Response(
          JSON.stringify({
            items: [
              { id: '27', snippet: { title: 'Education', assignable: true } },
              { id: '28', snippet: { title: 'Science & Technology', assignable: true } },
              { id: '18', snippet: { title: 'Short Movies', assignable: false } },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    };

    const { app } = buildTestApp(mockFetch);

    // Draft has no youtubeVideoId -> 0 quota units, local DB updated cleanly
    const draftRes = await request(app)
      .patch(`/api/v1/videos/${draftVideoId}/metadata`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', wsAId)
      .send({
        title: 'Refined Draft Title',
        tags: ['local', 'draft'],
      })
      .expect(200);

    expect(draftRes.body.data.syncedToYouTube).toBe(false);
    expect(draftRes.body.data.quotaUnitsCharged).toBe(0);
    expect(youtubePutCalls).toBe(0);

    // syncToYouTube: false skips YouTube API even on synced video
    const localOnlyRes = await request(app)
      .patch(`/api/v1/videos/${publishedVideoId}/metadata`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', wsAId)
      .send({
        title: 'Local Staging Title',
        syncToYouTube: false,
      })
      .expect(200);

    expect(localOnlyRes.body.data.syncedToYouTube).toBe(false);
    expect(youtubePutCalls).toBe(0);

    // VIEWER can list assignable YouTube categories (1 quota unit)
    const catRes = await request(app)
      .get(`/api/v1/videos/categories?channelId=${chAId}&regionCode=us`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', wsAId)
      .expect(200);

    expect(catRes.body.data.categories).toEqual([
      { id: '27', title: 'Education', assignable: true },
      { id: '28', title: 'Science & Technology', assignable: true },
    ]);

    const quota = await quotaTracker.getWorkspaceQuotaStatus(wsAId);
    expect(quota.usedUnits).toBe(QuotaConstants.COST_READ_LIST);
  });

  it('validates YouTube metadata limits, enforces RBAC, and preserves tenant isolation', async () => {
    const { app } = buildTestApp(async () => new Response('{}', { status: 200 }));

    // Empty body rejected by Zod refinement
    await request(app)
      .patch(`/api/v1/videos/${publishedVideoId}/metadata`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', wsAId)
      .send({})
      .expect(400);

    // Tags exceeding 500 joined characters rejected
    const longTags = Array.from({ length: 12 }, (_, i) => `tag_${i}_${'x'.repeat(40)}`);
    await request(app)
      .patch(`/api/v1/videos/${publishedVideoId}/metadata`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', wsAId)
      .send({ tags: longTags })
      .expect(400);

    // Non-numeric categoryId rejected
    await request(app)
      .patch(`/api/v1/videos/${publishedVideoId}/metadata`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', wsAId)
      .send({ categoryId: 'Education' })
      .expect(400);

    // VIEWER denied metadata mutation
    await request(app)
      .patch(`/api/v1/videos/${publishedVideoId}/metadata`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', wsAId)
      .send({ title: 'Unauthorized Viewer Edit' })
      .expect(403);

    // Cross-workspace mutation returns 404
    await request(app)
      .patch(`/api/v1/videos/${publishedVideoId}/metadata`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', wsBId)
      .send({ title: 'Cross Workspace Intrusion' })
      .expect(404);
  });
});
