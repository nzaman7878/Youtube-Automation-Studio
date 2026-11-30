import { describe, it, expect, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import {
  AuditAction,
  AuditTarget,
  SubscriptionTier,
  UserRole,
  YOUTUBE_OAUTH_SCOPES,
} from '@yt-studio/shared';
import { ChannelModel, type IChannelDocument } from '../models/channel.model.js';
import {
  type ChannelSettingsPatch,
  type ChannelSyncStatePatch,
  type IChannelRepository,
  type UpsertConnectedChannelRecord,
} from '../repositories/channel.repository.js';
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
import { ChannelService } from '../services/channel.service.js';
import { ChannelSyncService } from '../services/channel-sync.service.js';
import { ChannelController } from '../controllers/channel.controller.js';
import { QuotaController } from '../controllers/quota.controller.js';
import { youTubeOAuthController } from '../controllers/youtube-oauth.controller.js';
import { createYouTubeRouter } from '../routes/youtube.routes.js';
import { createRequireWorkspaceMember } from '../middlewares/workspace.middleware.js';
import { signAccessToken } from '../utils/jwt.js';
import { requestIdMiddleware } from '../middlewares/request-id.middleware.js';
import { errorMiddleware } from '../middlewares/error.middleware.js';

class InMemoryChannelRepository implements IChannelRepository {
  public channels: IChannelDocument[] = [];
  public statusHistory: string[] = [];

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
    workspaceId: string,
    channelId: string,
    patch: ChannelSyncStatePatch,
  ): Promise<IChannelDocument | null> {
    const target = await this.findByIdInWorkspace(workspaceId, channelId);
    if (!target) return null;
    this.statusHistory.push(patch.syncStatus);
    target.syncStatus = patch.syncStatus;
    if (patch.lastSyncedAt !== undefined) target.lastSyncedAt = patch.lastSyncedAt;
    if (patch.uploadsPlaylistId !== undefined) target.uploadsPlaylistId = patch.uploadsPlaylistId;
    if (patch.metadata !== undefined) target.metadata = patch.metadata;
    return target;
  }

  public async setDefaultChannel(): Promise<IChannelDocument | null> {
    return null;
  }

  public async softDeleteChannel(): Promise<IChannelDocument | null> {
    return null;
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
    return false;
  }
}

class InMemoryAuditRepository implements IAuditLogRepository {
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

const stubTokenService: IChannelTokenService = {
  getValidAccessToken: async (): Promise<AccessTokenResolution> => ({
    accessToken: 'ya29.sync-token',
    expiresAt: new Date(Date.now() + 3600_000),
    refreshed: false,
  }),
  handleUpstreamAuthFailure: async () => {
    throw new Error('unexpected');
  },
  revokeChannelTokens: async () => ({ upstreamRevoked: true }),
};

describe('Phase 33: Channel Sync (Metadata & Uploads Playlist)', () => {
  let channelRepo: InMemoryChannelRepository;
  let wsRepo: InMemoryWorkspaceRepository;
  let auditRepo: InMemoryAuditRepository;
  let quotaStore: InMemoryQuotaStore;
  let testApp: express.Express;

  let workspaceId: string;
  let channelId: string;
  let secondaryChannelId: string;
  let editorToken: string;
  let viewerToken: string;

  let fetchMode: 'normal' | 'empty_playlist' | 'upstream_error' = 'normal';

  const mockFetch: FetchLike = async (input) => {
    const url = new URL(String(input));

    if (fetchMode === 'upstream_error') {
      return new Response(
        JSON.stringify({ error: { code: 404, message: 'Channel not found' } }),
        { status: 404, headers: { 'Content-Type': 'application/json' } },
      );
    }

    if (url.pathname.endsWith('/channels')) {
      const requestedId = url.searchParams.get('id') ?? '';
      return new Response(
        JSON.stringify({
          items: [
            {
              id: requestedId,
              snippet: {
                title: 'Updated Studio Name',
                description: 'Fresh description from YouTube',
                customUrl: '@updatedstudio',
                country: 'CA',
                defaultLanguage: 'en',
                thumbnails: { high: { url: 'https://yt3.ggpht.com/updated.jpg' } },
              },
              statistics: {
                subscriberCount: '250000',
                videoCount: '120',
                viewCount: '15000000',
              },
              contentDetails: {
                relatedPlaylists: {
                  uploads: `UU${requestedId.slice(2)}`,
                },
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    if (url.pathname.endsWith('/playlistItems')) {
      if (fetchMode === 'empty_playlist') {
        return new Response(
          JSON.stringify({ error: { code: 404, message: 'Playlist cannot be found.' } }),
          { status: 404, headers: { 'Content-Type': 'application/json' } },
        );
      }

      const pageToken = url.searchParams.get('pageToken');
      if (!pageToken) {
        return new Response(
          JSON.stringify({
            nextPageToken: 'PAGE_2',
            pageInfo: { totalResults: 2 },
            items: [
              {
                id: 'pli-1',
                snippet: {
                  title: 'Video Episode 1',
                  description: 'Ep 1',
                  position: 0,
                  thumbnails: { high: { url: 'https://i.ytimg.com/vi/vid1/hqdefault.jpg' } },
                },
                contentDetails: {
                  videoId: 'vid1_abcdef',
                  videoPublishedAt: '2026-11-28T10:00:00.000Z',
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      return new Response(
        JSON.stringify({
          pageInfo: { totalResults: 2 },
          items: [
            {
              id: 'pli-2',
              snippet: {
                title: 'Video Episode 2',
                description: 'Ep 2',
                position: 1,
                thumbnails: { medium: { url: 'https://i.ytimg.com/vi/vid2/mqdefault.jpg' } },
              },
              contentDetails: {
                videoId: 'vid2_ghijkl',
                videoPublishedAt: '2026-11-29T10:00:00.000Z',
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    return new Response(JSON.stringify({}), { status: 404 });
  };

  beforeEach(async () => {
    fetchMode = 'normal';
    channelRepo = new InMemoryChannelRepository();
    wsRepo = new InMemoryWorkspaceRepository();
    auditRepo = new InMemoryAuditRepository();
    quotaStore = new InMemoryQuotaStore();

    const auditService = new AuditService(auditRepo);
    const quotaService = new QuotaTrackerService(quotaStore, wsRepo, channelRepo, auditService);
    const ytClient = new YouTubeClientService(stubTokenService, {
      fetchFn: mockFetch,
      sleepFn: async () => {},
      quotaHook: quotaService,
    });
    const syncService = new ChannelSyncService(channelRepo, ytClient, auditService);
    const chService = new ChannelService(channelRepo, wsRepo, auditService);

    const editorUser = 'usr-editor-33';
    const viewerUser = 'usr-viewer-33';
    const ws = await wsRepo.createWorkspace({
      name: 'Sync Studio',
      slug: 'sync-studio',
      tier: SubscriptionTier.PRO,
      ownerId: editorUser,
      members: [
        { userId: editorUser, role: UserRole.EDITOR, joinedAt: new Date() },
        { userId: viewerUser, role: UserRole.VIEWER, joinedAt: new Date() },
      ],
      quotaConfig: { dailyQuotaLimit: 10000, reservedUploadQuota: 6000, circuitBreakerPercent: 85 },
    });
    workspaceId = String(ws._id);

    const dummyCreds = {
      accessTokenEncrypted: {
        iv: '0123456789abcdef01234567',
        ciphertext: 'aabb',
        tag: '0123456789abcdef0123456789abcdef',
        encryptedAt: new Date(),
      },
      refreshTokenEncrypted: {
        iv: '0123456789abcdef01234567',
        ciphertext: 'ccdd',
        tag: '0123456789abcdef0123456789abcdef',
        encryptedAt: new Date(),
      },
      tokenExpiresAt: new Date(Date.now() + 3600_000),
      scopes: [...YOUTUBE_OAUTH_SCOPES],
    };

    const ch1 = await channelRepo.upsertConnectedChannel({
      workspaceId,
      youtubeChannelId: 'UC9999999999999999999991',
      metadata: {
        title: 'Old Title',
        description: '',
        subscriberCount: 10,
        videoCount: 0,
        viewCount: 0,
        defaultLanguage: 'en',
      },
      quotaBudget: { allocatedDailyUnits: 10000, usedTodayUnits: 0, lastResetDatePst: '2026-11-30' },
      credentials: dummyCreds,
      isDefault: true,
    });
    const ch2 = await channelRepo.upsertConnectedChannel({
      workspaceId,
      youtubeChannelId: 'UC9999999999999999999992',
      metadata: {
        title: 'Second Channel',
        description: '',
        subscriberCount: 5,
        videoCount: 0,
        viewCount: 0,
        defaultLanguage: 'en',
      },
      quotaBudget: { allocatedDailyUnits: 10000, usedTodayUnits: 0, lastResetDatePst: '2026-11-30' },
      credentials: dummyCreds,
      isDefault: false,
    });
    channelId = String(ch1._id);
    secondaryChannelId = String(ch2._id);

    editorToken = signAccessToken({ sub: editorUser, email: 'ed@s.dev', role: UserRole.EDITOR });
    viewerToken = signAccessToken({ sub: viewerUser, email: 'vw@s.dev', role: UserRole.VIEWER });

    testApp = express();
    testApp.use(express.json());
    testApp.use(requestIdMiddleware);
    testApp.use(
      '/api/v1/youtube',
      createYouTubeRouter(
        youTubeOAuthController,
        createRequireWorkspaceMember(wsRepo),
        new ChannelController(chService, syncService),
        new QuotaController(quotaService),
      ),
    );
    testApp.use(errorMiddleware);
  });

  it('syncs channel metadata & paginates uploads playlist (1 unit/page), transitions SYNCING->IDLE, and logs audit event', async () => {
    // VIEWER cannot trigger manual sync mutation (403)
    const viewerAttempt = await request(testApp)
      .post(`/api/v1/youtube/channels/${channelId}/sync`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({});
    expect(viewerAttempt.status).toBe(403);

    // EDITOR triggers full channel sync
    const syncRes = await request(testApp)
      .post(`/api/v1/youtube/channels/${channelId}/sync`)
      .set('Authorization', `Bearer ${editorToken}`)
      .set('x-workspace-id', workspaceId)
      .send({ includeUploads: true, maxPages: 5 });

    expect(syncRes.status).toBe(200);
    expect(syncRes.body.data.channel.metadata.title).toBe('Updated Studio Name');
    expect(syncRes.body.data.channel.metadata.subscriberCount).toBe(250000);
    expect(syncRes.body.data.channel.uploadsPlaylistId).toBe('UU9999999999999999999991');
    expect(syncRes.body.data.channel.syncStatus).toBe('IDLE');
    expect(syncRes.body.data.uploads.pagesFetched).toBe(2);
    expect(syncRes.body.data.uploads.items).toHaveLength(2);
    expect(syncRes.body.data.uploads.items[0].videoId).toBe('vid1_abcdef');
    expect(syncRes.body.data.uploads.items[1].videoId).toBe('vid2_ghijkl');
    // 1 unit for channels.list + 2 units for 2 playlistItems.list pages = 3 quota units
    expect(syncRes.body.data.quotaUnitsEstimated).toBe(3);
    expect(channelRepo.statusHistory).toEqual(['SYNCING', 'IDLE']);

    // Audit entry recorded
    const syncAudit = auditRepo.entries.find(
      (e) =>
        e.action === AuditAction.UPDATE &&
        e.targetType === AuditTarget.CHANNEL &&
        e.metadata?.['event'] === 'CHANNEL_SYNCED',
    );
    expect(syncAudit).toBeDefined();

    // VIEWER can paginate uploads playlist via GET /:channelId/uploads (1 quota unit per page)
    const uploadsPage1 = await request(testApp)
      .get(`/api/v1/youtube/channels/${channelId}/uploads`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId)
      .query({ maxResults: 10 });
    expect(uploadsPage1.status).toBe(200);
    expect(uploadsPage1.body.data.items).toHaveLength(1);
    expect(uploadsPage1.body.data.items[0].videoId).toBe('vid1_abcdef');
    expect(uploadsPage1.body.data.nextPageToken).toBe('PAGE_2');

    const uploadsPage2 = await request(testApp)
      .get(`/api/v1/youtube/channels/${channelId}/uploads`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId)
      .query({ maxResults: 10, pageToken: 'PAGE_2' });
    expect(uploadsPage2.status).toBe(200);
    expect(uploadsPage2.body.data.items).toHaveLength(1);
    expect(uploadsPage2.body.data.items[0].videoId).toBe('vid2_ghijkl');
    expect(uploadsPage2.body.data.nextPageToken).toBeUndefined();
  });

  it('handles empty uploads playlist (404 playlistNotFound) gracefully, marks ERROR on upstream failure, and supports sync-all', async () => {
    fetchMode = 'empty_playlist';
    const emptyRes = await request(testApp)
      .post(`/api/v1/youtube/channels/${channelId}/sync`)
      .set('Authorization', `Bearer ${editorToken}`)
      .set('x-workspace-id', workspaceId)
      .send({ includeUploads: true });

    expect(emptyRes.status).toBe(200);
    expect(emptyRes.body.data.uploads.items).toEqual([]);
    expect(emptyRes.body.data.channel.syncStatus).toBe('IDLE');

    // Bulk workspace sync across all active channels
    fetchMode = 'normal';
    const allRes = await request(testApp)
      .post('/api/v1/youtube/channels/sync-all')
      .set('Authorization', `Bearer ${editorToken}`)
      .set('x-workspace-id', workspaceId)
      .send({});

    expect(allRes.status).toBe(200);
    expect(allRes.body.data.synced).toHaveLength(2);
    expect(allRes.body.data.failed).toHaveLength(0);
    expect(allRes.body.data.synced.map((s: { channelId: string }) => s.channelId)).toEqual(
      expect.arrayContaining([channelId, secondaryChannelId]),
    );

    // Upstream failure marks syncStatus=ERROR
    fetchMode = 'upstream_error';
    const failRes = await request(testApp)
      .post(`/api/v1/youtube/channels/${channelId}/sync`)
      .set('Authorization', `Bearer ${editorToken}`)
      .set('x-workspace-id', workspaceId)
      .send({});
    expect(failRes.status).toBe(404);
    expect((await channelRepo.findById(channelId))!.syncStatus).toBe('ERROR');
  });
});
