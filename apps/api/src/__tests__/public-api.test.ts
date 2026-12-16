import { beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import {
  PrivacyStatus,
  SubscriptionTier,
  UserRole,
  VideoPipelineStatus,
  type ListVideosQueryInput,
} from '@yt-studio/shared';
import { ApiKeyModel, type IApiKeyDocument } from '../models/api-key.model.js';
import { ChannelModel, type IChannelDocument } from '../models/channel.model.js';
import { VideoModel, type IVideoDocument } from '../models/video.model.js';
import { WorkspaceModel, type IWorkspaceDocument } from '../models/workspace.model.js';
import {
  type CreateApiKeyRecord,
  type IApiKeyRepository,
} from '../repositories/api-key.repository.js';
import { type PaginatedResult } from '../repositories/base.repository.js';
import {
  type IChannelRepository,
  type UpsertConnectedChannelRecord,
} from '../repositories/channel.repository.js';
import { type IVideoRepository } from '../repositories/video.repository.js';
import {
  type CreateWorkspaceRecord,
  type IWorkspaceRepository,
} from '../repositories/workspace.repository.js';
import { PublicApiController } from '../controllers/public.controller.js';
import {
  createAuthenticateApiKey,
  hashApiKeyToken,
} from '../middlewares/api-key.middleware.js';
import { errorMiddleware } from '../middlewares/error.middleware.js';
import { requestIdMiddleware } from '../middlewares/request-id.middleware.js';
import {
  createMcpAuthRouter,
  createPublicApiRouter,
} from '../routes/public.routes.js';
import { type CreateAuditLogRecord } from '../repositories/audit-log.repository.js';
import { AnalyticsService } from '../services/analytics.service.js';
import { AuditService } from '../services/audit.service.js';
import { VideoMetadataService } from '../services/video-metadata.service.js';
import { VideoPublishService } from '../services/video-publish.service.js';

class InMemoryApiKeyRepository implements IApiKeyRepository {
  public keys: IApiKeyDocument[] = [];
  public touchedIds: string[] = [];

  public async createKey(data: CreateApiKeyRecord) {
    const doc = new ApiKeyModel({ ...data, isDeleted: false });
    this.keys.push(doc);
    return doc;
  }
  public async findByIdInWorkspace(workspaceId: string, keyId: string) {
    return (
      this.keys.find(
        (k) =>
          String(k._id) === keyId &&
          k.workspaceId === workspaceId &&
          !k.isDeleted,
      ) ?? null
    );
  }
  public async listByWorkspace(workspaceId: string) {
    return this.keys.filter((k) => k.workspaceId === workspaceId && !k.isDeleted);
  }
  public async revokeInWorkspace(workspaceId: string, keyId: string) {
    const doc = await this.findByIdInWorkspace(workspaceId, keyId);
    if (!doc || doc.revokedAt) return null;
    doc.revokedAt = new Date();
    return doc;
  }
  public async findActiveByHash(keyHash: string) {
    return (
      this.keys.find(
        (k) => k.keyHash === keyHash && !k.isDeleted && !k.revokedAt,
      ) ?? null
    );
  }
  public async touchLastUsed(keyId: string) {
    this.touchedIds.push(keyId);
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
  public async findByIdInWorkspaceWithCredentials() {
    return null;
  }
  public async findByIdWithCredentials() {
    return null;
  }
  public async findByWorkspaceAndYoutubeId() {
    return null;
  }
  public async listByWorkspace(workspaceId: string) {
    return this.channels.filter(
      (c) => c.workspaceId === workspaceId && !c.isDeleted,
    );
  }
  public async upsertConnectedChannel(data: UpsertConnectedChannelRecord) {
    const doc = new ChannelModel({ ...data, isActive: true, isDeleted: false });
    this.channels.push(doc);
    return doc;
  }
  public async updateChannelSettings() {
    return null;
  }
  public async updateChannelCredentials() {
    return null;
  }
  public async markChannelAuthError() {
    return null;
  }
  public async updateSyncState() {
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
  public async listByWorkspace(
    workspaceId: string,
    filter: Partial<ListVideosQueryInput> = {},
  ): Promise<PaginatedResult<IVideoDocument>> {
    const filtered = this.videos.filter((v) => {
      if (v.workspaceId !== workspaceId || v.isDeleted) return false;
      if (filter.channelId && v.channelId !== filter.channelId) return false;
      if (filter.status && v.status !== filter.status) return false;
      return true;
    });
    return {
      data: filtered,
      total: filtered.length,
      page: filter.page ?? 1,
      limit: filter.limit ?? 20,
      totalPages: 1,
    };
  }
  public async listScheduledByWorkspace(): Promise<PaginatedResult<IVideoDocument>> {
    return { data: [], total: 0, page: 1, limit: 20, totalPages: 1 };
  }
  public async findDueScheduledVideos() {
    return [];
  }
  public async createDraftVideo() {
    return null as unknown as IVideoDocument;
  }
  public async updateUploadSessionState(
    workspaceId: string,
    videoId: string,
    patch: Partial<IVideoDocument>,
  ) {
    const doc = await this.findByIdInWorkspace(workspaceId, videoId);
    if (!doc) return null;
    if (patch.metadata) doc.metadata = patch.metadata;
    if (patch.status) doc.status = patch.status;
    return doc;
  }
  public async upsertSyncedVideo() {
    return null as unknown as IVideoDocument;
  }
}

class NoopAuditService extends AuditService {
  public logs: CreateAuditLogRecord[] = [];
  public override async recordSafe(input: CreateAuditLogRecord) {
    this.logs.push(input);
    return null;
  }
}

describe('Phase 97: Public REST API (/api/v1/public), API Keys & OpenAPI Docs', () => {
  let app: express.Express;
  let workspaceId: string;
  let videoId: string;
  let editorKeyPlain: string;
  let viewerReadOnlyKeyPlain: string;
  let revokedKeyPlain: string;
  let expiredKeyPlain: string;
  let apiKeyRepo: InMemoryApiKeyRepository;

  beforeEach(async () => {
    apiKeyRepo = new InMemoryApiKeyRepository();
    const workspaceRepo = new InMemoryWorkspaceRepository();
    const channelRepo = new InMemoryChannelRepository();
    const videoRepo = new InMemoryVideoRepository();
    const audit = new NoopAuditService();

    const ws = await workspaceRepo.createWorkspace({
      name: 'Public API Creator Lab',
      slug: 'public-api-lab-97',
      ownerId: 'owner-97',
      tier: SubscriptionTier.PRO,
      members: [
        { userId: 'owner-97', role: UserRole.OWNER, joinedAt: new Date() },
        { userId: 'viewer-97', role: UserRole.VIEWER, joinedAt: new Date() },
      ],
      quotaConfig: {
        dailyQuotaLimit: 10000,
        reservedUploadQuota: 6000,
        circuitBreakerPercent: 85,
      },
    });
    workspaceId = String(ws._id);

    const ch = await channelRepo.upsertConnectedChannel({
      workspaceId,
      youtubeChannelId: 'UC_97_PUBLIC',
      metadata: {
        title: 'Creator Lab Public Channel',
        description: 'Public API demo',
        defaultLanguage: 'en',
        subscriberCount: 82000,
        videoCount: 15,
        viewCount: 950000,
      },
      quotaBudget: {
        allocatedDailyUnits: 10000,
        usedTodayUnits: 100,
        lastResetDatePst: '2026-12-16',
      },
      credentials: {
        accessTokenEncrypted: {
          iv: 'iv',
          ciphertext: 'secret-token',
          tag: 'tag',
          encryptedAt: new Date(),
        },
        refreshTokenEncrypted: {
          iv: 'iv',
          ciphertext: 'secret-refresh',
          tag: 'tag',
          encryptedAt: new Date(),
        },
        tokenExpiresAt: new Date(Date.now() + 3_600_000),
        scopes: [],
      },
    });

    const vid = new VideoModel({
      workspaceId,
      channelId: String(ch._id),
      status: VideoPipelineStatus.SEO_REVIEW,
      metadata: {
        title: 'Initial Public API Guide',
        description: 'Original description',
        tags: ['api', 'youtube'],
        categoryId: '28',
        privacyStatus: PrivacyStatus.PRIVATE,
        playlistIds: [],
      },
      statistics: { viewCount: 12000, likeCount: 640, commentCount: 45 },
      assets: { durationSeconds: 480 },
      isDeleted: false,
    });
    videoRepo.videos.push(vid);
    videoId = String(vid._id);

    editorKeyPlain = 'ytk_live_editor_97_secret_value';
    await apiKeyRepo.createKey({
      workspaceId,
      name: 'CI Automation Key',
      keyPrefix: 'ytk_live_edito...',
      keyHash: hashApiKeyToken(editorKeyPlain),
      scopes: ['videos:read', 'videos:write', 'analytics:read', 'mcp:read'],
      createdByUserId: 'owner-97',
    });

    viewerReadOnlyKeyPlain = 'ytk_live_viewer_97_secret_value';
    await apiKeyRepo.createKey({
      workspaceId,
      name: 'Analytics Reader Key',
      keyPrefix: 'ytk_live_viewe...',
      keyHash: hashApiKeyToken(viewerReadOnlyKeyPlain),
      scopes: ['videos:read', 'analytics:read', 'videos:write'],
      createdByUserId: 'viewer-97',
    });

    revokedKeyPlain = 'ytk_live_revoked_97_secret_value';
    const revoked = await apiKeyRepo.createKey({
      workspaceId,
      name: 'Revoked Key',
      keyPrefix: 'ytk_live_revok...',
      keyHash: hashApiKeyToken(revokedKeyPlain),
      scopes: ['videos:read'],
      createdByUserId: 'owner-97',
    });
    await apiKeyRepo.revokeInWorkspace(workspaceId, String(revoked._id));

    expiredKeyPlain = 'ytk_live_expired_97_secret_value';
    await apiKeyRepo.createKey({
      workspaceId,
      name: 'Expired Key',
      keyPrefix: 'ytk_live_expir...',
      keyHash: hashApiKeyToken(expiredKeyPlain),
      scopes: ['videos:read'],
      createdByUserId: 'owner-97',
      expiresAt: new Date('2025-01-01T00:00:00Z'),
    });

    const controller = new PublicApiController({
      workspaceRepo,
      channelRepo,
      videoRepo,
      analyticsSvc: new AnalyticsService({ workspaceRepo, channelRepo, videoRepo }),
      metadataSvc: new VideoMetadataService({ channelRepo, videoRepo, audit }),
      publishSvc: new VideoPublishService({
        videoRepo,
        audit,
        nowProvider: () => new Date('2026-12-16T10:00:00Z'),
      }),
    });

    const apiKeyGuard = createAuthenticateApiKey({
      apiKeyRepo,
      workspaceRepo,
      nowProvider: () => new Date('2026-12-16T10:00:00Z'),
    });

    app = express();
    app.use(requestIdMiddleware);
    app.use(express.json());
    app.use('/api/v1/public', createPublicApiRouter(controller, apiKeyGuard));
    app.use('/api/v1/mcp', createMcpAuthRouter(controller, apiKeyGuard));
    app.use(errorMiddleware);
  });

  it('serves OpenAPI 3.0.3 spec and HTML/JSON API docs publicly without auth', async () => {
    const specRes = await request(app).get('/api/v1/public/openapi.json');
    expect(specRes.status).toBe(200);
    expect(specRes.body.openapi).toBe('3.0.3');
    expect(specRes.body.paths).toHaveProperty('/public/videos');
    expect(specRes.body.paths).toHaveProperty('/mcp/auth/verify');

    const docsHtmlRes = await request(app).get('/api/v1/public/docs');
    expect(docsHtmlRes.status).toBe(200);
    expect(docsHtmlRes.text).toContain('YT Automation Studio — Public REST API v1');
    expect(docsHtmlRes.text).toContain('/api/v1/public/openapi.json');
  });

  it('enforces API key authentication, rejects revoked/expired keys and cross-tenant headers, and supports /mcp/auth/verify', async () => {
    const missing = await request(app).get('/api/v1/public/me');
    expect(missing.status).toBe(401);

    const revoked = await request(app)
      .get('/api/v1/public/me')
      .set('x-api-key', revokedKeyPlain);
    expect(revoked.status).toBe(401);

    const expired = await request(app)
      .get('/api/v1/public/me')
      .set('Authorization', `Bearer ${expiredKeyPlain}`);
    expect(expired.status).toBe(401);

    const foreignWs = await request(app)
      .get('/api/v1/public/me')
      .set('x-api-key', editorKeyPlain)
      .set('x-workspace-id', 'ws-foreign-999');
    expect(foreignWs.status).toBe(403);

    const meRes = await request(app)
      .get('/api/v1/public/me')
      .set('x-api-key', editorKeyPlain);
    expect(meRes.status).toBe(200);
    expect(meRes.body.data).toMatchObject({
      workspaceId,
      workspaceName: 'Public API Creator Lab',
      role: UserRole.OWNER,
    });
    expect(apiKeyRepo.touchedIds.length).toBeGreaterThanOrEqual(1);

    const mcpVerifyRes = await request(app)
      .post('/api/v1/mcp/auth/verify')
      .set('Authorization', `Bearer ${editorKeyPlain}`)
      .send({});
    expect(mcpVerifyRes.status).toBe(200);
    expect(mcpVerifyRes.body.data.workspaceId).toBe(workspaceId);
  });

  it('serves channels, videos, analytics, and mutations while enforcing RBAC & scopes', async () => {
    // Channels scrub credentials
    const channelsRes = await request(app)
      .get('/api/v1/public/channels')
      .set('x-api-key', viewerReadOnlyKeyPlain);
    expect(channelsRes.status).toBe(200);
    expect(channelsRes.body.data.channels).toHaveLength(1);
    expect(JSON.stringify(channelsRes.body.data)).not.toContain('secret-token');

    const videosRes = await request(app)
      .get('/api/v1/public/videos?status=SEO_REVIEW')
      .set('Authorization', `Bearer ${viewerReadOnlyKeyPlain}`);
    expect(videosRes.status).toBe(200);
    expect(videosRes.body.data.videos).toHaveLength(1);

    const analyticsRes = await request(app)
      .get('/api/v1/public/analytics/channel?window=7D')
      .set('x-api-key', viewerReadOnlyKeyPlain);
    expect(analyticsRes.status).toBe(200);
    expect(analyticsRes.body.data.window).toBe('7D');

    // VIEWER creator key cannot execute write mutations even if videos:write scope exists
    const viewerWriteDenied = await request(app)
      .patch(`/api/v1/public/videos/${videoId}/metadata`)
      .set('x-api-key', viewerReadOnlyKeyPlain)
      .send({ title: 'Blocked Viewer Write', syncToYouTube: false });
    expect(viewerWriteDenied.status).toBe(403);

    // OWNER key updates metadata & schedules publish cleanly
    const patchRes = await request(app)
      .patch(`/api/v1/public/videos/${videoId}/metadata`)
      .set('Authorization', `Bearer ${editorKeyPlain}`)
      .send({
        title: 'Public REST API Production Title',
        tags: ['api', 'youtube', 'public'],
        syncToYouTube: false,
      });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.data.video.metadata.title).toBe(
      'Public REST API Production Title',
    );

    const schedRes = await request(app)
      .post(`/api/v1/public/videos/${videoId}/schedule`)
      .set('x-api-key', editorKeyPlain)
      .send({
        scheduledPublishTime: '2026-12-22T16:00:00.000Z',
        syncToYouTube: false,
      });
    expect(schedRes.status).toBe(200);
    expect(schedRes.body.data.video.status).toBe(VideoPipelineStatus.SCHEDULED);
  });
});
