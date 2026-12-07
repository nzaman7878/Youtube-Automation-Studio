import { beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import {
  SubscriptionTier,
  UserRole,
  VideoPipelineStatus,
} from '@yt-studio/shared';
import { AuditLogModel, type IAuditLogDocument } from '../models/audit-log.model.js';
import { ChannelModel, type IChannelDocument } from '../models/channel.model.js';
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
  type CreateDraftVideoRecord,
  type IVideoRepository,
  type ListVideosFilter,
  type UpdateUploadSessionPatch,
  type UpsertSyncedVideoRecord,
} from '../repositories/video.repository.js';
import {
  type CreateWorkspaceRecord,
  type IWorkspaceRepository,
} from '../repositories/workspace.repository.js';
import { VideoController } from '../controllers/video.controller.js';
import { errorMiddleware } from '../middlewares/error.middleware.js';
import { requestIdMiddleware } from '../middlewares/request-id.middleware.js';
import { createRequireWorkspaceMember } from '../middlewares/workspace.middleware.js';
import { createVideoRouter } from '../routes/video.routes.js';
import { AuditService } from '../services/audit.service.js';
import { ChannelSyncService } from '../services/channel-sync.service.js';
import {
  type AccessTokenResolution,
  type IChannelTokenService,
} from '../services/channel-token.service.js';
import {
  InMemoryVideoCacheStore,
  VideoCacheService,
} from '../services/video-cache.service.js';
import { VideoMetadataService } from '../services/video-metadata.service.js';
import { VideoSyncService } from '../services/video-sync.service.js';
import { VideoUploadService } from '../services/video-upload.service.js';
import { YouTubeClientService } from '../services/youtube-client.service.js';
import { signAccessToken } from '../utils/jwt.js';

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
  public async listByWorkspace(
    workspaceId: string,
    filter: ListVideosFilter = {},
  ): Promise<PaginatedResult<IVideoDocument>> {
    const filtered = this.videos.filter(
      (v) =>
        v.workspaceId === workspaceId &&
        (!filter.channelId || v.channelId === filter.channelId) &&
        (!filter.status || v.status === filter.status) &&
        !v.isDeleted,
    );
    return {
      data: filtered,
      total: filtered.length,
      page: 1,
      limit: 20,
      totalPages: 1,
    };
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
    if (patch.youtubeVideoId !== undefined) doc.youtubeVideoId = patch.youtubeVideoId;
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

describe('Phase 77: Content Pipeline Draft Card & Stage Transition API', () => {
  let app: express.Express;
  let workspaceId: string;
  let otherWorkspaceId: string;
  let channelId: string;
  let videoRepo: InMemoryVideoRepository;
  let auditRepo: InMemoryAuditLogRepository;
  let ownerToken: string;
  let viewerToken: string;

  beforeEach(async () => {
    const workspaceRepo = new InMemoryWorkspaceRepository();
    const channelRepo = new InMemoryChannelRepository();
    videoRepo = new InMemoryVideoRepository();
    auditRepo = new InMemoryAuditLogRepository();

    const ws = await workspaceRepo.createWorkspace({
      name: 'Pipeline Studio',
      slug: 'pipeline-studio',
      ownerId: 'owner-77',
      tier: SubscriptionTier.PRO,
      members: [
        { userId: 'owner-77', role: UserRole.OWNER, joinedAt: new Date() },
        { userId: 'viewer-77', role: UserRole.VIEWER, joinedAt: new Date() },
      ],
      quotaConfig: {
        dailyQuotaLimit: 10000,
        reservedUploadQuota: 6000,
        circuitBreakerPercent: 85,
      },
    });
    workspaceId = String(ws._id);

    const otherWs = await workspaceRepo.createWorkspace({
      name: 'Foreign Studio',
      slug: 'foreign-77',
      ownerId: 'foreign-77',
      tier: SubscriptionTier.PRO,
      members: [{ userId: 'foreign-77', role: UserRole.OWNER, joinedAt: new Date() }],
      quotaConfig: {
        dailyQuotaLimit: 10000,
        reservedUploadQuota: 6000,
        circuitBreakerPercent: 85,
      },
    });
    otherWorkspaceId = String(otherWs._id);

    const ch = await channelRepo.upsertConnectedChannel({
      workspaceId,
      youtubeChannelId: 'UCphase77chan0000000001',
      metadata: {
        title: 'Main Channel',
        description: 'Channel desc',
        defaultLanguage: 'en',
        subscriberCount: 1000,
        viewCount: 50000,
        videoCount: 10,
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

    const audit = new AuditService(auditRepo);
    const cacheSvc = new VideoCacheService(new InMemoryVideoCacheStore());
    const tokenService: IChannelTokenService = {
      async getValidAccessToken(): Promise<AccessTokenResolution> {
        return {
          accessToken: 'ya29.test',
          expiresAt: new Date(Date.now() + 3600_000),
          refreshed: false,
        };
      },
      async handleUpstreamAuthFailure(): Promise<never> {
        throw new Error('auth error');
      },
      async revokeChannelTokens() {
        return { upstreamRevoked: true };
      },
    };
    const ytClient = new YouTubeClientService(tokenService, {
      fetchFn: async () => new Response('{}', { status: 200 }),
    });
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
    const appInstance = express();
    appInstance.use(express.json());
    appInstance.use(requestIdMiddleware);
    appInstance.use(
      '/api/v1/videos',
      createVideoRouter(controller, createRequireWorkspaceMember(workspaceRepo)),
    );
    appInstance.use(errorMiddleware);
    app = appInstance;

    ownerToken = signAccessToken({
      sub: 'owner-77',
      email: 'owner@ytstudio.dev',
      role: UserRole.OWNER,
    });
    viewerToken = signAccessToken({
      sub: 'viewer-77',
      email: 'viewer@ytstudio.dev',
      role: UserRole.VIEWER,
    });
  });

  it('creates pipeline cards via POST /api/v1/videos and transitions stages across columns with RBAC & guardrail checks', async () => {
    const viewerCreate = await request(app)
      .post('/api/v1/videos')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({ channelId, title: 'Unauthorized Viewer Draft' });
    expect(viewerCreate.status).toBe(403);

    const created = await request(app)
      .post('/api/v1/videos')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        channelId,
        title: 'Docker Compose Security Deep Dive',
        description: 'Kanban card test video',
        tags: ['docker', 'security'],
        status: VideoPipelineStatus.IDEA,
      });

    expect(created.status).toBe(201);
    const videoId = created.body.data.video.id as string;
    expect(created.body.data.video.status).toBe(VideoPipelineStatus.IDEA);

    const movedToScripting = await request(app)
      .patch(`/api/v1/videos/${videoId}/stage`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({ status: VideoPipelineStatus.SCRIPTING, note: 'Assigned to script agent' });

    expect(movedToScripting.status).toBe(200);
    expect(movedToScripting.body.data).toMatchObject({
      previousStatus: VideoPipelineStatus.IDEA,
      currentStatus: VideoPipelineStatus.SCRIPTING,
    });
    expect(movedToScripting.body.data.video.status).toBe(VideoPipelineStatus.SCRIPTING);

    // Un-uploaded draft cannot jump straight to PUBLISHED
    const blockedPublish = await request(app)
      .patch(`/api/v1/videos/${videoId}/stage`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({ status: VideoPipelineStatus.PUBLISHED });
    expect(blockedPublish.status).toBe(400);

    // Once uploaded (youtubeVideoId assigned), transition to PUBLISHED succeeds
    await videoRepo.updateUploadSessionState(workspaceId, videoId, {
      youtubeVideoId: 'ytVid770001',
    });
    const allowedPublish = await request(app)
      .patch(`/api/v1/videos/${videoId}/stage`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({ status: VideoPipelineStatus.PUBLISHED });
    expect(allowedPublish.status).toBe(200);
    expect(allowedPublish.body.data.currentStatus).toBe(VideoPipelineStatus.PUBLISHED);

    // Foreign workspace rejected cleanly
    const crossTenant = await request(app)
      .patch(`/api/v1/videos/${videoId}/stage`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', otherWorkspaceId)
      .send({ status: VideoPipelineStatus.IDEA });
    expect(crossTenant.status).toBe(403);

    expect(
      auditRepo.entries.some(
        (e) => e.metadata?.['event'] === 'VIDEO_PIPELINE_STAGE_CHANGED',
      ),
    ).toBe(true);
  });
});
