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
import { PlaylistModel, type IPlaylistDocument } from '../models/playlist.model.js';
import {
  type IPlaylistRepository,
  type ListPlaylistsFilter,
  type UpdatePlaylistPatch,
  type UpsertPlaylistRecord,
} from '../repositories/playlist.repository.js';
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
import {
  InMemoryVideoCacheStore,
  VideoCacheService,
} from '../services/video-cache.service.js';
import { PlaylistService } from '../services/playlist.service.js';
import { PlaylistController } from '../controllers/playlist.controller.js';
import { createPlaylistRouter } from '../routes/playlist.routes.js';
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

class InMemoryPlaylistRepository implements IPlaylistRepository {
  public playlists: IPlaylistDocument[] = [];

  public async findByIdInWorkspace(
    workspaceId: string,
    playlistId: string,
  ): Promise<IPlaylistDocument | null> {
    return (
      this.playlists.find(
        (p) => String(p._id) === playlistId && p.workspaceId === workspaceId && !p.isDeleted,
      ) ?? null
    );
  }

  public async findByYouTubeIdInWorkspace(
    workspaceId: string,
    youtubePlaylistId: string,
  ): Promise<IPlaylistDocument | null> {
    return (
      this.playlists.find(
        (p) =>
          p.workspaceId === workspaceId &&
          p.youtubePlaylistId === youtubePlaylistId &&
          !p.isDeleted,
      ) ?? null
    );
  }

  public async listByWorkspace(
    workspaceId: string,
    filter: ListPlaylistsFilter = {},
  ): Promise<PaginatedResult<IPlaylistDocument>> {
    const searchLower = filter.search?.trim().toLowerCase();
    const filtered = this.playlists.filter((p) => {
      if (p.workspaceId !== workspaceId || p.isDeleted) return false;
      if (filter.channelId && p.channelId !== filter.channelId) return false;
      if (filter.privacyStatus && p.privacyStatus !== filter.privacyStatus) return false;
      if (searchLower && !p.title.toLowerCase().includes(searchLower)) return false;
      return true;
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

  public async upsertPlaylist(data: UpsertPlaylistRecord): Promise<IPlaylistDocument> {
    const existing = this.playlists.find(
      (p) =>
        p.channelId === data.channelId &&
        p.youtubePlaylistId === data.youtubePlaylistId &&
        !p.isDeleted,
    );

    if (existing) {
      existing.workspaceId = data.workspaceId;
      existing.title = data.title;
      existing.description = data.description;
      existing.privacyStatus = data.privacyStatus;
      existing.itemCount = data.itemCount;
      if (data.thumbnailUrl !== undefined) existing.thumbnailUrl = data.thumbnailUrl;
      if (data.items !== undefined) existing.items = data.items;
      if (data.publishedAt !== undefined) existing.publishedAt = data.publishedAt;
      existing.etag = data.etag;
      existing.lastSyncedAt = data.lastSyncedAt;
      existing.updatedAt = new Date();
      return existing;
    }

    const doc = new PlaylistModel({
      workspaceId: data.workspaceId,
      channelId: data.channelId,
      youtubePlaylistId: data.youtubePlaylistId,
      title: data.title,
      description: data.description,
      privacyStatus: data.privacyStatus,
      itemCount: data.itemCount,
      thumbnailUrl: data.thumbnailUrl,
      items: data.items ?? [],
      publishedAt: data.publishedAt,
      etag: data.etag,
      lastSyncedAt: data.lastSyncedAt,
      isDeleted: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    this.playlists.push(doc);
    return doc;
  }

  public async updatePlaylistInWorkspace(
    workspaceId: string,
    playlistId: string,
    patch: UpdatePlaylistPatch,
  ): Promise<IPlaylistDocument | null> {
    const existing = await this.findByIdInWorkspace(workspaceId, playlistId);
    if (!existing) return null;
    if (patch.title !== undefined) existing.title = patch.title;
    if (patch.description !== undefined) existing.description = patch.description;
    if (patch.privacyStatus !== undefined) existing.privacyStatus = patch.privacyStatus;
    if (patch.itemCount !== undefined) existing.itemCount = patch.itemCount;
    if (patch.thumbnailUrl !== undefined) existing.thumbnailUrl = patch.thumbnailUrl;
    if (patch.items !== undefined) existing.items = patch.items;
    if (patch.etag !== undefined) existing.etag = patch.etag;
    if (patch.lastSyncedAt !== undefined) existing.lastSyncedAt = patch.lastSyncedAt;
    existing.updatedAt = new Date();
    return existing;
  }

  public async softDeleteInWorkspace(
    workspaceId: string,
    playlistId: string,
  ): Promise<IPlaylistDocument | null> {
    const existing = await this.findByIdInWorkspace(workspaceId, playlistId);
    if (!existing) return null;
    existing.isDeleted = true;
    existing.deletedAt = new Date();
    return existing;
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
    if (patch.resumableUpload !== undefined) existing.resumableUpload = patch.resumableUpload;
    return existing;
  }

  public async upsertSyncedVideo(data: UpsertSyncedVideoRecord): Promise<IVideoDocument> {
    const doc = new VideoModel({ ...data, createdAt: new Date(), updatedAt: new Date() });
    // Avoid attempting real Mongo save in tests when playlistService calls videoDoc.save()
    doc.save = async () => doc;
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

describe('Phase 35: Playlist management', () => {
  let channelRepo: InMemoryChannelRepository;
  let playlistRepo: InMemoryPlaylistRepository;
  let videoRepo: InMemoryVideoRepository;
  let workspaceRepo: InMemoryWorkspaceRepository;
  let auditRepo: InMemoryAuditLogRepository;
  let quotaStore: InMemoryQuotaStore;
  let quotaTracker: QuotaTrackerService;
  let videoCacheStore: InMemoryVideoCacheStore;

  const ownerId = '11111111-1111-4111-8111-111111111111';
  const viewerId = '22222222-2222-4222-8222-222222222222';
  let wsAId: string;
  let wsBId: string;
  let chAId: string;
  const ytChAId = 'UC1234567890123456789012';
  let localSyncedVideoId: string;
  let localDraftVideoId: string;

  let ownerToken: string;
  let viewerToken: string;

  beforeEach(async () => {
    channelRepo = new InMemoryChannelRepository();
    playlistRepo = new InMemoryPlaylistRepository();
    videoRepo = new InMemoryVideoRepository();
    workspaceRepo = new InMemoryWorkspaceRepository();
    auditRepo = new InMemoryAuditLogRepository();
    quotaStore = new InMemoryQuotaStore();
    quotaTracker = new QuotaTrackerService(quotaStore, workspaceRepo, channelRepo);
    videoCacheStore = new InMemoryVideoCacheStore();

    const wsA = await workspaceRepo.createWorkspace({
      name: 'Playlist Workspace',
      slug: 'playlist-ws',
      ownerId,
      tier: SubscriptionTier.PRO,
      members: [
        { userId: ownerId, role: UserRole.OWNER, joinedAt: new Date() },
        { userId: viewerId, role: UserRole.VIEWER, joinedAt: new Date() },
      ],
      quotaConfig: { dailyQuotaLimit: 10000, reservedUploadQuota: 6000, circuitBreakerPercent: 85 },
    });
    const wsB = await workspaceRepo.createWorkspace({
      name: 'Other Workspace',
      slug: 'other-ws',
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
        title: 'Creator Channel',
        description: '',
        subscriberCount: 500,
        videoCount: 10,
        viewCount: 5000,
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

    const syncedVid = await videoRepo.upsertSyncedVideo({
      workspaceId: wsAId,
      channelId: chAId,
      youtubeVideoId: 'vidAlpha_01',
      status: VideoPipelineStatus.PUBLISHED,
      metadata: {
        title: 'Synced Video One',
        description: 'Demo',
        tags: [],
        categoryId: '27',
        privacyStatus: PrivacyStatus.PUBLIC,
        playlistIds: [],
      },
      assets: {},
      statistics: { viewCount: 100, likeCount: 10, commentCount: 1 },
      lastSyncedAt: new Date(),
    });
    localSyncedVideoId = String(syncedVid._id);

    const draftVid = new VideoModel({
      workspaceId: wsAId,
      channelId: chAId,
      status: VideoPipelineStatus.SCRIPTING,
      metadata: {
        title: 'Unpublished Draft',
        description: '',
        tags: [],
        categoryId: '27',
        privacyStatus: PrivacyStatus.PRIVATE,
        playlistIds: [],
      },
      assets: {},
      statistics: { viewCount: 0, likeCount: 0, commentCount: 0 },
      isDeleted: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    videoRepo.videos.push(draftVid);
    localDraftVideoId = String(draftVid._id);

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
          accessToken: 'ya29.playlist-token',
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
    const cacheSvc = new VideoCacheService(videoCacheStore);
    const svc = new PlaylistService({
      channelRepo,
      playlistRepo,
      videoRepo,
      ytClient,
      videoCache: cacheSvc,
      audit,
    });
    const controller = new PlaylistController(svc);
    const guard = createRequireWorkspaceMember(workspaceRepo);

    const app = express();
    app.use(express.json());
    app.use(requestIdMiddleware);
    app.use('/api/v1/playlists', createPlaylistRouter(controller, guard));
    app.use(errorMiddleware);

    return { app, cacheSvc };
  }

  it('syncs paginated channel playlists and playlist items with exact quota estimation and idempotent upserts', async () => {
    const mockFetch: FetchLike = async (url) => {
      const parsed = new URL(String(url));
      if (parsed.pathname.endsWith('/playlists')) {
        const token = parsed.searchParams.get('pageToken');
        if (!token) {
          return new Response(
            JSON.stringify({
              nextPageToken: 'PL_PAGE_2',
              items: [
                {
                  id: 'PL_SERIES_00001',
                  etag: 'etag-pl-1',
                  snippet: {
                    title: 'TypeScript Mastery',
                    description: 'Full TS series',
                    publishedAt: '2026-11-20T09:00:00Z',
                    thumbnails: { high: { url: 'https://i.ytimg.com/pl1.jpg' } },
                  },
                  status: { privacyStatus: 'public' },
                  contentDetails: { itemCount: 1 },
                },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            items: [
              {
                id: 'PL_SERIES_00002',
                etag: 'etag-pl-2',
                snippet: { title: 'DevOps Deep Dive', description: 'Docker & CI' },
                status: { privacyStatus: 'unlisted' },
                contentDetails: { itemCount: 0 },
              },
            ],
          }),
          { status: 200 },
        );
      }

      if (parsed.pathname.endsWith('/playlistItems')) {
        const plId = parsed.searchParams.get('playlistId');
        if (plId === 'PL_SERIES_00001') {
          return new Response(
            JSON.stringify({
              items: [
                {
                  id: 'PLI_ITEM_1',
                  snippet: { title: 'Episode 1', position: 0 },
                  contentDetails: {
                    videoId: 'vidAlpha_01',
                    videoPublishedAt: '2026-11-21T10:00:00Z',
                  },
                },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ items: [] }), { status: 200 });
      }

      return new Response('{}', { status: 404 });
    };

    const { app } = buildTestApp(mockFetch);

    const res = await request(app)
      .post('/api/v1/playlists/sync')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', wsAId)
      .send({ channelId: chAId })
      .expect(200);

    expect(res.body.data.syncedCount).toBe(2);
    // 2 /playlists pages + 2 /playlistItems fetches = 4 quota units
    expect(res.body.data.pagesFetched).toBe(4);
    expect(res.body.data.quotaUnitsEstimated).toBe(4);
    expect(playlistRepo.playlists).toHaveLength(2);
    expect(playlistRepo.playlists[0]?.items).toHaveLength(1);

    // Re-sync remains idempotent
    await request(app)
      .post('/api/v1/playlists/sync')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', wsAId)
      .send({ channelId: chAId, includeItems: false })
      .expect(200);
    expect(playlistRepo.playlists).toHaveLength(2);

    const listRes = await request(app)
      .get('/api/v1/playlists?privacyStatus=public&search=TypeScript')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', wsAId)
      .expect(200);
    expect(listRes.body.data).toHaveLength(1);
    expect(listRes.body.data[0].title).toBe('TypeScript Mastery');
  });

  it('creates, updates, populates, reorders, removes items from, and deletes playlists with quota & video cache sync', async () => {
    const calls: Array<{ method: string; path: string; body?: Record<string, unknown> }> = [];
    let itemCounter = 0;

    const mockFetch: FetchLike = async (url, init) => {
      const parsed = new URL(String(url));
      const method = init?.method ?? 'GET';
      const parsedBody =
        typeof init?.body === 'string'
          ? (JSON.parse(init.body) as Record<string, unknown>)
          : undefined;
      calls.push({ method, path: parsed.pathname, body: parsedBody });

      if (parsed.pathname.endsWith('/playlists') && method === 'POST') {
        const snippet = (parsedBody?.['snippet'] ?? {}) as Record<string, unknown>;
        const status = (parsedBody?.['status'] ?? {}) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            id: 'PL_CREATED_1001',
            etag: 'etag-create',
            snippet: {
              title: snippet['title'],
              description: snippet['description'],
              publishedAt: '2026-12-01T00:00:00Z',
            },
            status: { privacyStatus: status['privacyStatus'] },
            contentDetails: { itemCount: 0 },
          }),
          { status: 200 },
        );
      }

      if (parsed.pathname.endsWith('/playlists') && method === 'PUT') {
        const snippet = (parsedBody?.['snippet'] ?? {}) as Record<string, unknown>;
        const status = (parsedBody?.['status'] ?? {}) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            id: parsedBody?.['id'],
            etag: 'etag-update',
            snippet: { title: snippet['title'], description: snippet['description'] },
            status: { privacyStatus: status['privacyStatus'] },
          }),
          { status: 200 },
        );
      }

      if (parsed.pathname.endsWith('/playlistItems') && method === 'POST') {
        itemCounter += 1;
        return new Response(
          JSON.stringify({
            id: `PLI_NEW_${itemCounter}`,
            snippet: { title: `Item ${itemCounter}`, position: itemCounter - 1 },
          }),
          { status: 200 },
        );
      }

      if (parsed.pathname.endsWith('/playlistItems') && method === 'PUT') {
        return new Response(
          JSON.stringify({ id: parsedBody?.['id'], snippet: parsedBody?.['snippet'] }),
          { status: 200 },
        );
      }

      if (
        (parsed.pathname.endsWith('/playlistItems') || parsed.pathname.endsWith('/playlists')) &&
        method === 'DELETE'
      ) {
        return new Response(null, { status: 204 });
      }

      return new Response('{}', { status: 404 });
    };

    const { app, cacheSvc } = buildTestApp(mockFetch);

    // Seed cache entry for synced video to confirm invalidation when playlist membership changes
    await cacheSvc.setVideo({
      id: localSyncedVideoId,
      workspaceId: wsAId,
      youtubeVideoId: 'vidAlpha_01',
    });

    // 1) Create playlist (50 quota units)
    const createRes = await request(app)
      .post('/api/v1/playlists')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', wsAId)
      .send({
        channelId: chAId,
        title: 'Launch Playbook',
        description: 'Initial steps',
        privacyStatus: PrivacyStatus.UNLISTED,
      })
      .expect(201);

    const playlistId = createRes.body.data.playlist.id as string;
    expect(createRes.body.data.playlist.youtubePlaylistId).toBe('PL_CREATED_1001');

    // 2) Update playlist title + privacy (50 quota units)
    const updateRes = await request(app)
      .patch(`/api/v1/playlists/${playlistId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', wsAId)
      .send({ title: 'Launch Playbook v2', privacyStatus: PrivacyStatus.PUBLIC })
      .expect(200);
    expect(updateRes.body.data.playlist.title).toBe('Launch Playbook v2');
    expect(updateRes.body.data.playlist.privacyStatus).toBe(PrivacyStatus.PUBLIC);

    // 3) Add two items: one by local Video ID, one by raw YouTube ID
    await request(app)
      .post(`/api/v1/playlists/${playlistId}/items`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', wsAId)
      .send({ videoId: localSyncedVideoId })
      .expect(201);

    // Confirm local VideoDocument updated playlistIds and cache invalidated
    const updatedLocalVid = await videoRepo.findByIdInWorkspace(wsAId, localSyncedVideoId);
    expect(updatedLocalVid?.metadata.playlistIds).toContain('PL_CREATED_1001');
    expect(await cacheSvc.getById(wsAId, localSyncedVideoId)).toBeNull();

    const addSecondRes = await request(app)
      .post(`/api/v1/playlists/${playlistId}/items`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', wsAId)
      .send({ youtubeVideoId: 'vidBeta__02' })
      .expect(201);

    expect(addSecondRes.body.data.playlist.items).toHaveLength(2);
    expect(addSecondRes.body.data.playlist.items[0].youtubeVideoId).toBe('vidAlpha_01');
    expect(addSecondRes.body.data.playlist.items[1].youtubeVideoId).toBe('vidBeta__02');

    // Draft without youtubeVideoId fails with 400
    await request(app)
      .post(`/api/v1/playlists/${playlistId}/items`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', wsAId)
      .send({ videoId: localDraftVideoId })
      .expect(400);

    // 4) Reorder second item to position 0
    const reorderRes = await request(app)
      .patch(`/api/v1/playlists/${playlistId}/items/PLI_NEW_2`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', wsAId)
      .send({ position: 0 })
      .expect(200);

    expect(reorderRes.body.data.playlist.items[0].playlistItemId).toBe('PLI_NEW_2');
    expect(reorderRes.body.data.playlist.items[0].position).toBe(0);
    expect(reorderRes.body.data.playlist.items[1].playlistItemId).toBe('PLI_NEW_1');
    expect(reorderRes.body.data.playlist.items[1].position).toBe(1);

    // 5) Remove first item and verify reindex
    const removeItemRes = await request(app)
      .delete(`/api/v1/playlists/${playlistId}/items/PLI_NEW_2`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', wsAId)
      .expect(200);

    expect(removeItemRes.body.data.playlist.items).toHaveLength(1);
    expect(removeItemRes.body.data.playlist.items[0].position).toBe(0);

    // 6) Delete playlist and confirm local soft delete + video cleanup + 50-unit charges
    await request(app)
      .delete(`/api/v1/playlists/${playlistId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', wsAId)
      .expect(200);

    expect(await playlistRepo.findByIdInWorkspace(wsAId, playlistId)).toBeNull();
    expect(updatedLocalVid?.metadata.playlistIds).not.toContain('PL_CREATED_1001');

    // 7 mutations executed * 50 units each = 350 units consumed
    const quotaStatus = await quotaTracker.getWorkspaceQuotaStatus(wsAId);
    expect(quotaStatus.usedUnits).toBe(7 * QuotaConstants.COST_MUTATION);
    expect(calls).toHaveLength(7);

    const deleteAudit = auditRepo.entries.find(
      (entry) =>
        entry.targetType === AuditTarget.CHANNEL &&
        entry.action === AuditAction.DELETE &&
        entry.metadata?.['event'] === 'PLAYLIST_DELETED',
    );
    expect(deleteAudit).toBeDefined();
  });

  it('enforces RBAC and multi-tenant workspace isolation on playlist endpoints', async () => {
    const seeded = await playlistRepo.upsertPlaylist({
      workspaceId: wsAId,
      channelId: chAId,
      youtubePlaylistId: 'PL_TENANT_ONLY',
      title: 'Private Tenant List',
      description: '',
      privacyStatus: PrivacyStatus.PRIVATE,
      itemCount: 0,
      items: [],
      lastSyncedAt: new Date(),
    });
    const seededId = String(seeded._id);

    const { app } = buildTestApp(async () => new Response('{}', { status: 200 }));

    // VIEWER can read
    await request(app)
      .get(`/api/v1/playlists/${seededId}`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', wsAId)
      .expect(200);

    // VIEWER cannot create/update/delete
    await request(app)
      .post('/api/v1/playlists')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', wsAId)
      .send({ channelId: chAId, title: 'Blocked' })
      .expect(403);

    await request(app)
      .patch(`/api/v1/playlists/${seededId}`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', wsAId)
      .send({ title: 'Blocked Update' })
      .expect(403);

    // Cross-workspace access returns 404
    await request(app)
      .get(`/api/v1/playlists/${seededId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', wsBId)
      .expect(404);
  });
});
