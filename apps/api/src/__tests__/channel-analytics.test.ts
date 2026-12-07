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

describe('Phase 84: Channel Analytics Overview API (/api/v1/analytics/channel)', () => {
  let app: express.Express;
  let workspaceId: string;
  let otherWorkspaceId: string;
  let ch1Id: string;
  let ch2Id: string;
  let viewerToken: string;
  let foreignToken: string;

  beforeEach(async () => {
    const workspaceRepo = new InMemoryWorkspaceRepository();
    const channelRepo = new InMemoryChannelRepository();
    const videoRepo = new InMemoryVideoRepository();

    const ws = await workspaceRepo.createWorkspace({
      name: 'Analytics Studio',
      slug: 'analytics-studio',
      ownerId: 'owner-84',
      tier: SubscriptionTier.PRO,
      members: [
        { userId: 'owner-84', role: UserRole.OWNER, joinedAt: new Date() },
        { userId: 'viewer-84', role: UserRole.VIEWER, joinedAt: new Date() },
      ],
      quotaConfig: {
        dailyQuotaLimit: 10000,
        reservedUploadQuota: 6000,
        circuitBreakerPercent: 85,
      },
    });
    workspaceId = String(ws._id);

    const otherWs = await workspaceRepo.createWorkspace({
      name: 'Foreign Studio 84',
      slug: 'foreign-84',
      ownerId: 'foreign-84',
      tier: SubscriptionTier.PRO,
      members: [{ userId: 'foreign-84', role: UserRole.OWNER, joinedAt: new Date() }],
      quotaConfig: {
        dailyQuotaLimit: 10000,
        reservedUploadQuota: 6000,
        circuitBreakerPercent: 85,
      },
    });
    otherWorkspaceId = String(otherWs._id);

    const makeChannel = (ytId: string, title: string, subs: number, views: number) =>
      channelRepo.upsertConnectedChannel({
        workspaceId,
        youtubeChannelId: ytId,
        metadata: {
          title,
          description: 'Tech channel',
          defaultLanguage: 'en',
          subscriberCount: subs,
          videoCount: 10,
          viewCount: views,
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

    const ch1 = await makeChannel('UC_ANA_1', 'Main Tech', 100_000, 1_000_000);
    const ch2 = await makeChannel('UC_ANA_2', 'Shorts Lab', 25_000, 500_000);
    ch1Id = String(ch1._id);
    ch2Id = String(ch2._id);

    await videoRepo.upsertSyncedVideo({
      workspaceId,
      channelId: ch1Id,
      youtubeVideoId: 'yt_v1',
      status: VideoPipelineStatus.PUBLISHED,
      metadata: {
        title: 'Main Deep Dive',
        description: 'Desc',
        tags: ['tech'],
        categoryId: '28',
        privacyStatus: PrivacyStatus.PUBLIC,
        playlistIds: [],
      },
      assets: { durationSeconds: 600 },
      statistics: { viewCount: 200_000, likeCount: 10_000, commentCount: 500 },
      lastSyncedAt: new Date(),
    });

    await videoRepo.upsertSyncedVideo({
      workspaceId,
      channelId: ch2Id,
      youtubeVideoId: 'yt_v2',
      status: VideoPipelineStatus.PUBLISHED,
      metadata: {
        title: 'Quick Tip Short',
        description: 'Short',
        tags: ['shorts'],
        categoryId: '28',
        privacyStatus: PrivacyStatus.PUBLIC,
        playlistIds: [],
      },
      assets: { durationSeconds: 60 },
      statistics: { viewCount: 300_000, likeCount: 18_000, commentCount: 900 },
      lastSyncedAt: new Date(),
    });

    viewerToken = signAccessToken({
      sub: 'viewer-84',
      email: 'viewer84@studio.test',
      role: UserRole.VIEWER,
    });
    foreignToken = signAccessToken({
      sub: 'foreign-84',
      email: 'foreign84@studio.test',
      role: UserRole.OWNER,
    });

    const service = new AnalyticsService({
      workspaceRepo,
      channelRepo,
      videoRepo,
      nowProvider: () => new Date('2026-12-07T12:00:00.000Z'),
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

  it('aggregates workspace & channel-scoped KPIs, daily time series across 7D/28D windows, and top videos', async () => {
    const allRes = await request(app)
      .get('/api/v1/analytics/channel')
      .query({ window: '28D' })
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);

    expect(allRes.status).toBe(200);
    expect(allRes.body.data.window).toBe('28D');
    expect(allRes.body.data.kpis.totalSubscribers).toBe(125_000);
    expect(allRes.body.data.kpis.totalViews).toBe(1_500_000);
    expect(allRes.body.data.dailySeries).toHaveLength(28);
    expect(allRes.body.data.topVideos).toHaveLength(2);
    expect(allRes.body.data.topVideos[0].title).toBe('Quick Tip Short');

    const ch1Res = await request(app)
      .get('/api/v1/analytics/channel')
      .query({ channelId: ch1Id, window: '7D' })
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);

    expect(ch1Res.status).toBe(200);
    expect(ch1Res.body.data.window).toBe('7D');
    expect(ch1Res.body.data.selectedChannelId).toBe(ch1Id);
    expect(ch1Res.body.data.kpis.totalSubscribers).toBe(100_000);
    expect(ch1Res.body.data.dailySeries).toHaveLength(7);
    expect(ch1Res.body.data.topVideos).toHaveLength(1);
    expect(ch1Res.body.data.topVideos[0].title).toBe('Main Deep Dive');
  });

  it('rejects unknown channels (404) and enforces cross-tenant isolation (403)', async () => {
    const missingChannelRes = await request(app)
      .get('/api/v1/analytics/channel')
      .query({ channelId: 'ch-missing' })
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);
    expect(missingChannelRes.status).toBe(404);

    const crossTenant = await request(app)
      .get('/api/v1/analytics/channel')
      .set('Authorization', `Bearer ${foreignToken}`)
      .set('x-workspace-id', workspaceId);
    expect(crossTenant.status).toBe(403);

    const ownForeign = await request(app)
      .get('/api/v1/analytics/channel')
      .query({ channelId: ch1Id })
      .set('Authorization', `Bearer ${foreignToken}`)
      .set('x-workspace-id', otherWorkspaceId);
    expect(ownForeign.status).toBe(404);
  });
});
