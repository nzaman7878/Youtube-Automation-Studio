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
import {
  VideoUploadService,
  YOUTUBE_CHUNK_ALIGNMENT_BYTES,
  parseContentRangeHeader,
  parseRangeLastByte,
} from '../services/video-upload.service.js';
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

describe('Phase 36: Video upload (resumable)', () => {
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
  const ytChAId = 'UC1234567890123456789012';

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
      name: 'Upload Studio',
      slug: 'upload-studio',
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
      slug: 'other-studio',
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
      metadata: {
        title: 'Creator Upload Channel',
        description: '',
        subscriberCount: 100,
        videoCount: 0,
        viewCount: 0,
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
          accessToken: 'ya29.upload-token',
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
    const uploadSvc = new VideoUploadService({
      channelRepo,
      videoRepo,
      ytClient,
      videoCache: cacheSvc,
      audit,
    });

    const controller = new VideoController(vidSync, uploadSvc);
    const guard = createRequireWorkspaceMember(workspaceRepo);

    const app = express();
    app.use(express.json());
    app.use(requestIdMiddleware);
    app.use('/api/v1/videos', createVideoRouter(controller, guard));
    app.use(errorMiddleware);

    return { app, uploadSvc, cacheSvc };
  }

  it('parses Google Range and Content-Range upload headers cleanly', () => {
    expect(parseRangeLastByte('bytes=0-262143')).toBe(262143);
    expect(parseRangeLastByte(null)).toBeUndefined();
    expect(parseRangeLastByte('invalid')).toBeUndefined();

    expect(parseContentRangeHeader('bytes 262144-299999/300000')).toEqual({
      start: 262144,
      end: 299999,
      total: 300000,
    });
    expect(parseContentRangeHeader('bytes 500-100/600')).toBeUndefined();
    expect(parseContentRangeHeader('bytes 0-600/600')).toBeUndefined();
  });

  it('initiates resumable session using reserved upload quota, uploads multi-chunk binary & final chunks with 308 -> 200 completion, and omits sessionUri from JSON', async () => {
    const totalBytes = YOUTUBE_CHUNK_ALIGNMENT_BYTES + 37_856; // 262144 + 37856 = 300000
    const sessionUri = 'https://www.googleapis.com/upload/youtube/v3/videos?upload_id=sess-36';
    const chunkCalls: Array<{ contentRange: string; contentLength: number }> = [];

    const mockFetch: FetchLike = async (url, init) => {
      const urlStr = String(url);
      const method = init?.method ?? 'GET';
      const headers = new Headers(init?.headers);

      if (urlStr.includes('uploadType=resumable') && method === 'POST') {
        expect(headers.get('x-upload-content-length')).toBe(String(totalBytes));
        expect(headers.get('x-upload-content-type')).toBe('video/mp4');
        return new Response(null, {
          status: 200,
          headers: { Location: sessionUri },
        });
      }

      if (urlStr === sessionUri && method === 'PUT') {
        const contentRange = headers.get('content-range') ?? '';
        const contentLength = Number(headers.get('content-length') ?? '0');

        if (contentRange === `bytes */${totalBytes}`) {
          return new Response(null, {
            status: 308,
            headers: { Range: 'bytes=0-262143' },
          });
        }

        chunkCalls.push({ contentRange, contentLength });

        if (contentRange.startsWith('bytes 0-262143/')) {
          return new Response(null, {
            status: 308,
            headers: { Range: 'bytes=0-262143' },
          });
        }

        return new Response(
          JSON.stringify({
            id: 'ytUp_000001',
            etag: 'etag-upload-done',
            snippet: {
              title: 'Resumable Demo Video',
              publishedAt: '2026-12-01T18:00:00.000Z',
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      return new Response('{}', { status: 404 });
    };

    // Consume general quota up to general threshold (4000) so only CRITICAL_UPLOAD budget remains
    await quotaTracker.consume({
      workspaceId: wsAId,
      channelId: chAId,
      cost: 4000,
      priority: 'STANDARD',
    });

    const { app, cacheSvc } = buildTestApp(mockFetch);

    // 1) Initiate upload session (succeeds via CRITICAL_UPLOAD reservation, charges 1600 units)
    const initRes = await request(app)
      .post('/api/v1/videos/upload/initiate')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', wsAId)
      .send({
        channelId: chAId,
        title: 'Resumable Demo Video',
        description: 'Chunked binary upload',
        tags: ['resumable', 'upload'],
        privacyStatus: PrivacyStatus.PRIVATE,
        mimeType: 'video/mp4',
        totalBytes,
        chunkSizeBytes: YOUTUBE_CHUNK_ALIGNMENT_BYTES,
      })
      .expect(201);

    const videoId = initRes.body.data.videoId as string;
    expect(initRes.body.data.sessionActive).toBe(true);
    expect(initRes.body.data.progressPercent).toBe(0);

    const quotaAfterInit = await quotaTracker.getWorkspaceQuotaStatus(wsAId);
    expect(quotaAfterInit.usedUnits).toBe(4000 + QuotaConstants.COST_VIDEO_UPLOAD);

    // 2) Reject unaligned intermediate chunk (< 256 KiB before EOF)
    await request(app)
      .put(`/api/v1/videos/${videoId}/upload/chunk?offset=0`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', wsAId)
      .set('Content-Type', 'application/octet-stream')
      .send(Buffer.alloc(1024, 1))
      .expect(400);

    // 3) Upload chunk #1 (256 KiB binary) -> 308 Resume Incomplete (0 additional quota units)
    const chunk1Res = await request(app)
      .put(`/api/v1/videos/${videoId}/upload/chunk`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', wsAId)
      .set('Content-Type', 'application/octet-stream')
      .set('Content-Range', `bytes 0-${YOUTUBE_CHUNK_ALIGNMENT_BYTES - 1}/${totalBytes}`)
      .send(Buffer.alloc(YOUTUBE_CHUNK_ALIGNMENT_BYTES, 7))
      .expect(200);

    expect(chunk1Res.body.data.completed).toBe(false);
    expect(chunk1Res.body.data.uploadedBytes).toBe(YOUTUBE_CHUNK_ALIGNMENT_BYTES);
    expect(chunk1Res.body.data.progressPercent).toBe(87);

    const quotaAfterChunk1 = await quotaTracker.getWorkspaceQuotaStatus(wsAId);
    expect(quotaAfterChunk1.usedUnits).toBe(4000 + QuotaConstants.COST_VIDEO_UPLOAD);

    // 4) VIEWER can inspect upload progress via GET /upload/status (probes upstream 308)
    const probeRes = await request(app)
      .get(`/api/v1/videos/${videoId}/upload/status`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', wsAId)
      .expect(200);

    expect(probeRes.body.data.status).toBe('UPLOADING');
    expect(probeRes.body.data.uploadedBytes).toBe(YOUTUBE_CHUNK_ALIGNMENT_BYTES);

    // 5) Upload final chunk (37,856 bytes) -> 200 OK completion, updates status + cache + audit
    const chunk2Res = await request(app)
      .put(`/api/v1/videos/${videoId}/upload/chunk`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', wsAId)
      .set('Content-Type', 'application/octet-stream')
      .set(
        'Content-Range',
        `bytes ${YOUTUBE_CHUNK_ALIGNMENT_BYTES}-${totalBytes - 1}/${totalBytes}`,
      )
      .send(Buffer.alloc(37_856, 9))
      .expect(200);

    expect(chunk2Res.body.data.completed).toBe(true);
    expect(chunk2Res.body.data.progressPercent).toBe(100);
    expect(chunk2Res.body.data.youtubeVideoId).toBe('ytUp_000001');
    expect(chunk2Res.body.data.video.status).toBe(VideoPipelineStatus.PUBLISHED);
    // Ensure Google resumable sessionUri is never leaked in API JSON
    expect(chunk2Res.body.data.video.resumableUpload?.sessionUri).toBeUndefined();
    expect(chunk2Res.body.data.video.resumableUpload?.status).toBe('COMPLETED');

    const cached = await cacheSvc.getById(wsAId, videoId);
    expect(cached?.['youtubeVideoId']).toBe('ytUp_000001');

    const publishAudit = auditRepo.entries.find(
      (entry) =>
        entry.targetType === AuditTarget.VIDEO &&
        entry.action === AuditAction.PUBLISH &&
        entry.metadata?.['event'] === 'VIDEO_UPLOAD_COMPLETED',
    );
    expect(publishAudit).toBeDefined();
    expect(chunkCalls).toHaveLength(2);
  });

  it('resumes interrupted buffer uploads cleanly from remote offset and enforces RBAC + workspace isolation', async () => {
    const totalBytes = YOUTUBE_CHUNK_ALIGNMENT_BYTES * 2 + 12_000; // 536,288 bytes (3 aligned chunks)
    const sessionUri = 'https://www.googleapis.com/upload/youtube/v3/videos?upload_id=resume-99';
    const uploadedRanges: string[] = [];
    let remoteAckEnd = YOUTUBE_CHUNK_ALIGNMENT_BYTES - 1; // First 256 KiB already uploaded prior to crash

    const mockFetch: FetchLike = async (url, init) => {
      const urlStr = String(url);
      const headers = new Headers(init?.headers);
      if (urlStr.includes('uploadType=resumable')) {
        return new Response(null, { status: 200, headers: { Location: sessionUri } });
      }
      if (urlStr === sessionUri && init?.method === 'PUT') {
        const range = headers.get('content-range') ?? '';
        if (range === `bytes */${totalBytes}`) {
          return new Response(null, {
            status: 308,
            headers: { Range: `bytes=0-${remoteAckEnd}` },
          });
        }
        uploadedRanges.push(range);
        if (range.startsWith(`bytes ${YOUTUBE_CHUNK_ALIGNMENT_BYTES}-`)) {
          remoteAckEnd = YOUTUBE_CHUNK_ALIGNMENT_BYTES * 2 - 1;
          return new Response(null, {
            status: 308,
            headers: { Range: `bytes=0-${remoteAckEnd}` },
          });
        }
        return new Response(JSON.stringify({ id: 'ytResumed01' }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    };

    const { app, uploadSvc } = buildTestApp(mockFetch);

    // VIEWER denied initiation
    await request(app)
      .post('/api/v1/videos/upload/initiate')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', wsAId)
      .send({
        channelId: chAId,
        title: 'Blocked Upload',
        mimeType: 'video/mp4',
        totalBytes,
      })
      .expect(403);

    const init = await uploadSvc.initiateResumableUpload(wsAId, {
      channelId: chAId,
      title: 'Interrupted Recovery Video',
      mimeType: 'video/mp4',
      totalBytes,
      chunkSizeBytes: YOUTUBE_CHUNK_ALIGNMENT_BYTES,
      notifySubscribers: true,
      madeForKids: false,
    });

    // Cross-workspace status probe returns 404
    await request(app)
      .get(`/api/v1/videos/${init.videoId}/upload/status`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', wsBId)
      .expect(404);

    // uploadBufferInChunks probes YouTube, skips bytes 0..262143, and uploads ONLY chunks 2 & 3
    const result = await uploadSvc.uploadBufferInChunks(
      wsAId,
      init.videoId,
      Buffer.alloc(totalBytes, 3),
    );

    expect(result.completed).toBe(true);
    expect(result.youtubeVideoId).toBe('ytResumed01');
    expect(uploadedRanges).toEqual([
      `bytes ${YOUTUBE_CHUNK_ALIGNMENT_BYTES}-${YOUTUBE_CHUNK_ALIGNMENT_BYTES * 2 - 1}/${totalBytes}`,
      `bytes ${YOUTUBE_CHUNK_ALIGNMENT_BYTES * 2}-${totalBytes - 1}/${totalBytes}`,
    ]);
  });
});
