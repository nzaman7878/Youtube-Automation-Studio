import { beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import {
  PrivacyStatus,
  SubscriptionTier,
  UserRole,
  VideoPipelineStatus,
  estimateScriptMetrics,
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

describe('Phase 79: Video Script Persistence & Metrics API (/api/v1/videos/:videoId/script)', () => {
  let app: express.Express;
  let workspaceId: string;
  let otherWorkspaceId: string;
  let videoId: string;
  let auditRepo: InMemoryAuditLogRepository;
  let ownerToken: string;
  let viewerToken: string;
  let foreignToken: string;

  beforeEach(async () => {
    const workspaceRepo = new InMemoryWorkspaceRepository();
    const channelRepo = new InMemoryChannelRepository();
    const videoRepo = new InMemoryVideoRepository();
    auditRepo = new InMemoryAuditLogRepository();

    const ws = await workspaceRepo.createWorkspace({
      name: 'Script Studio',
      slug: 'script-studio',
      ownerId: 'owner-79',
      tier: SubscriptionTier.PRO,
      members: [
        { userId: 'owner-79', role: UserRole.OWNER, joinedAt: new Date() },
        { userId: 'viewer-79', role: UserRole.VIEWER, joinedAt: new Date() },
      ],
      quotaConfig: {
        dailyQuotaLimit: 10000,
        reservedUploadQuota: 6000,
        circuitBreakerPercent: 85,
      },
    });
    workspaceId = String(ws._id);

    const otherWs = await workspaceRepo.createWorkspace({
      name: 'Foreign Studio 79',
      slug: 'foreign-79',
      ownerId: 'foreign-79',
      tier: SubscriptionTier.PRO,
      members: [{ userId: 'foreign-79', role: UserRole.OWNER, joinedAt: new Date() }],
      quotaConfig: {
        dailyQuotaLimit: 10000,
        reservedUploadQuota: 6000,
        circuitBreakerPercent: 85,
      },
    });
    otherWorkspaceId = String(otherWs._id);

    const ch = await channelRepo.upsertConnectedChannel({
      workspaceId,
      youtubeChannelId: 'UCphase79chan0000000001',
      metadata: {
        title: 'Script Channel',
        description: 'Desc',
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

    const draft = await videoRepo.createDraftVideo({
      workspaceId,
      channelId: String(ch._id),
      status: VideoPipelineStatus.IDEA,
      metadata: {
        title: 'Zero-Downtime Schema Migrations',
        description: '',
        tags: ['database'],
        categoryId: '28',
        privacyStatus: PrivacyStatus.PRIVATE,
        playlistIds: [],
      },
    });
    videoId = String(draft._id);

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
      sub: 'owner-79',
      email: 'owner@ytstudio.dev',
      role: UserRole.OWNER,
    });
    viewerToken = signAccessToken({
      sub: 'viewer-79',
      email: 'viewer@ytstudio.dev',
      role: UserRole.VIEWER,
    });
    foreignToken = signAccessToken({
      sub: 'foreign-79',
      email: 'foreign@ytstudio.dev',
      role: UserRole.OWNER,
    });
  });

  it('reads null initial script, saves multi-section script with computed runtime & advanceToScripting, and enforces RBAC + tenant boundaries', async () => {
    const initialGet = await request(app)
      .get(`/api/v1/videos/${videoId}/script`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);

    expect(initialGet.status).toBe(200);
    expect(initialGet.body.data.script).toBeNull();
    expect(initialGet.body.data.status).toBe(VideoPipelineStatus.IDEA);

    const payload = {
      openingHook: 'Stop taking production databases offline during column renames.',
      hookVisualDirection: 'Terminal animation of dual-write migration',
      sections: [
        {
          heading: 'Expand & Contract Pattern',
          timestampStart: '00:20',
          spokenScript:
            'First add the nullable column and backfill in small indexed batches before switching application reads.',
          visualCue: 'Architecture diagram',
        },
        {
          heading: 'Verifying Zero Dropped Writes',
          timestampStart: '02:00',
          spokenScript:
            'Shadow compare read outputs in staging and monitor p99 lock waits before dropping the legacy field.',
        },
      ],
      closingCta: 'Watch the next video on distributed Redis locks.',
      ctaType: 'NEXT_VIDEO' as const,
      bRollNotes: ['Grafana lock wait chart'],
      advanceToScripting: true,
    };

    const viewerSave = await request(app)
      .put(`/api/v1/videos/${videoId}/script`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId)
      .send(payload);
    expect(viewerSave.status).toBe(403);

    const savedRes = await request(app)
      .put(`/api/v1/videos/${videoId}/script`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send(payload);

    const expectedMetrics = estimateScriptMetrics(payload);
    expect(savedRes.status).toBe(200);
    expect(savedRes.body.data.video.status).toBe(VideoPipelineStatus.SCRIPTING);
    expect(savedRes.body.data.script).toMatchObject({
      openingHook: payload.openingHook,
      wordCount: expectedMetrics.wordCount,
      estimatedDurationSeconds: expectedMetrics.estimatedDurationSeconds,
      bRollNotes: ['Grafana lock wait chart'],
    });

    const getSaved = await request(app)
      .get(`/api/v1/videos/${videoId}/script`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);
    expect(getSaved.status).toBe(200);
    expect(getSaved.body.data.script.sections).toHaveLength(2);

    const foreignRead = await request(app)
      .get(`/api/v1/videos/${videoId}/script`)
      .set('Authorization', `Bearer ${foreignToken}`)
      .set('x-workspace-id', otherWorkspaceId);
    expect(foreignRead.status).toBe(404);

    expect(
      auditRepo.entries.some(
        (e) => e.metadata?.['event'] === 'VIDEO_SCRIPT_SAVED',
      ),
    ).toBe(true);
  });
});
