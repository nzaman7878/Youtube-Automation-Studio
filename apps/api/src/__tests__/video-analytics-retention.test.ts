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
import { ChannelModel, type IChannelDocument } from '../models/channel.model.js';
import { VideoModel, type IVideoDocument } from '../models/video.model.js';
import { WorkspaceModel, type IWorkspaceDocument } from '../models/workspace.model.js';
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
import { AnalyticsController } from '../controllers/analytics.controller.js';
import { errorMiddleware } from '../middlewares/error.middleware.js';
import { requestIdMiddleware } from '../middlewares/request-id.middleware.js';
import { createRequireWorkspaceMember } from '../middlewares/workspace.middleware.js';
import { createAnalyticsRouter } from '../routes/analytics.routes.js';
import { AnalyticsService } from '../services/analytics.service.js';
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
    filter: Partial<ListVideosQueryInput> = {},
  ): Promise<PaginatedResult<IVideoDocument>> {
    const filtered = this.videos.filter((v) => {
      if (v.workspaceId !== workspaceId || v.isDeleted) return false;
      if (filter.channelId && v.channelId !== filter.channelId) return false;
      return true;
    });
    return {
      data: filtered,
      total: filtered.length,
      page: 1,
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
  public async createDraftVideo(data: CreateDraftVideoRecord) {
    const doc = new VideoModel({ ...data, isDeleted: false });
    this.videos.push(doc);
    return doc;
  }
  public async updateUploadSessionState(
    _w: string,
    _v: string,
    _p: UpdateUploadSessionPatch,
  ) {
    return null;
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

describe('Phase 85: Video-Level Retention & Analytics API (/api/v1/analytics/videos/:videoId)', () => {
  let app: express.Express;
  let workspaceId: string;
  let otherWorkspaceId: string;
  let videoId: string;
  let viewerToken: string;
  let foreignToken: string;

  beforeEach(async () => {
    const workspaceRepo = new InMemoryWorkspaceRepository();
    const channelRepo = new InMemoryChannelRepository();
    const videoRepo = new InMemoryVideoRepository();

    const ws = await workspaceRepo.createWorkspace({
      name: 'Retention Studio',
      slug: 'retention-studio',
      ownerId: 'owner-85',
      tier: SubscriptionTier.PRO,
      members: [
        { userId: 'owner-85', role: UserRole.OWNER, joinedAt: new Date() },
        { userId: 'viewer-85', role: UserRole.VIEWER, joinedAt: new Date() },
      ],
      quotaConfig: {
        dailyQuotaLimit: 10000,
        reservedUploadQuota: 6000,
        circuitBreakerPercent: 85,
      },
    });
    workspaceId = String(ws._id);

    const otherWs = await workspaceRepo.createWorkspace({
      name: 'Foreign Studio 85',
      slug: 'foreign-85',
      ownerId: 'foreign-85',
      tier: SubscriptionTier.PRO,
      members: [{ userId: 'foreign-85', role: UserRole.OWNER, joinedAt: new Date() }],
      quotaConfig: {
        dailyQuotaLimit: 10000,
        reservedUploadQuota: 6000,
        circuitBreakerPercent: 85,
      },
    });
    otherWorkspaceId = String(otherWs._id);

    const ch = await channelRepo.upsertConnectedChannel({
      workspaceId,
      youtubeChannelId: 'UC_RET_85',
      metadata: {
        title: 'Retention Lab',
        description: 'Deep retention analytics',
        defaultLanguage: 'en',
        subscriberCount: 80_000,
        videoCount: 40,
        viewCount: 900_000,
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

    const vid = await videoRepo.upsertSyncedVideo({
      workspaceId,
      channelId: String(ch._id),
      youtubeVideoId: 'yt_ret_1',
      status: VideoPipelineStatus.PUBLISHED,
      metadata: {
        title: 'Retention Curve Walkthrough',
        description: 'Tutorial',
        tags: ['retention'],
        categoryId: '28',
        privacyStatus: PrivacyStatus.PUBLIC,
        playlistIds: [],
      },
      assets: { durationSeconds: 600 },
      statistics: { viewCount: 120_000, likeCount: 6_200, commentCount: 420 },
      lastSyncedAt: new Date(),
    });
    videoId = String(vid._id);

    viewerToken = signAccessToken({
      sub: 'viewer-85',
      email: 'viewer85@studio.test',
      role: UserRole.VIEWER,
    });
    foreignToken = signAccessToken({
      sub: 'foreign-85',
      email: 'foreign85@studio.test',
      role: UserRole.OWNER,
    });

    const service = new AnalyticsService({
      workspaceRepo,
      channelRepo,
      videoRepo,
    });
    const controller = new AnalyticsController(service);

    app = express();
    app.use(requestIdMiddleware);
    app.use(express.json());
    app.use(
      '/api/v1/analytics',
      createAnalyticsRouter(controller, createRequireWorkspaceMember(workspaceRepo)),
    );
    app.use(errorMiddleware);
  });

  it('returns video-level KPIs, 11-point retention curve, drop-off insights, traffic sources, and channel benchmark delta', async () => {
    const res = await request(app)
      .get(`/api/v1/analytics/videos/${videoId}`)
      .query({ window: '28D' })
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);

    expect(res.status).toBe(200);
    expect(res.body.data.videoId).toBe(videoId);
    expect(res.body.data.durationSeconds).toBe(600);
    expect(res.body.data.metrics.views).toBe(120_000);
    expect(res.body.data.metrics.averageViewPercentage).toBeGreaterThan(50);
    expect(res.body.data.retentionCurve).toHaveLength(11);
    expect(res.body.data.retentionCurve[0]).toEqual({ second: 0, percentage: 100 });
    expect(res.body.data.retentionCurve[10].second).toBe(600);
    expect(res.body.data.dropOffInsights.length).toBeGreaterThanOrEqual(1);
    expect(res.body.data.trafficSources).toHaveLength(4);
    expect(typeof res.body.data.channelBenchmarks.deltaFromChannelAvgPercent).toBe('number');
  });

  it('enforces 404 for unknown video and cross-tenant isolation', async () => {
    const missing = await request(app)
      .get('/api/v1/analytics/videos/missing-vid')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);
    expect(missing.status).toBe(404);

    const crossTenant = await request(app)
      .get(`/api/v1/analytics/videos/${videoId}`)
      .set('Authorization', `Bearer ${foreignToken}`)
      .set('x-workspace-id', otherWorkspaceId);
    expect(crossTenant.status).toBe(404);
  });
});
