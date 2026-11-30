import { describe, it, expect, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import {
  AuditAction,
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
  type AuditLogFilter,
  type AuditLogPage,
  type CreateAuditLogRecord,
  type IAuditLogRepository,
} from '../repositories/audit-log.repository.js';
import { AuditService } from '../services/audit.service.js';
import {
  type DiscoveredYouTubeChannel,
  type GoogleTokenExchangeResponse,
  type IGoogleOAuthClient,
} from '../services/google-oauth.client.js';
import { YouTubeOAuthService } from '../services/youtube-oauth.service.js';
import { ChannelService } from '../services/channel.service.js';
import { ChannelTokenService } from '../services/channel-token.service.js';
import { YouTubeOAuthController } from '../controllers/youtube-oauth.controller.js';
import { ChannelController } from '../controllers/channel.controller.js';
import { createYouTubeRouter } from '../routes/youtube.routes.js';
import { createRequireWorkspaceMember } from '../middlewares/workspace.middleware.js';
import { TokenEncryptionService } from '../services/token-encryption.service.js';
import { InMemoryRateLimitStore } from '../services/rate-limit-store.js';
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
    return this.channels
      .filter((c) => c.workspaceId === workspaceId && !c.isDeleted && (includeInactive || c.isActive))
      .sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
  }

  public async upsertConnectedChannel(
    data: UpsertConnectedChannelRecord,
  ): Promise<IChannelDocument> {
    const existing = await this.findByWorkspaceAndYoutubeId(
      data.workspaceId,
      data.youtubeChannelId,
    );
    if (existing) {
      existing.metadata = data.metadata;
      existing.credentials = data.credentials;
      existing.isActive = true;
      if (data.isDefault !== undefined) existing.isDefault = data.isDefault;
      return existing;
    }

    const doc = new ChannelModel({
      ...data,
      syncStatus: data.syncStatus ?? 'IDLE',
      lastSyncedAt: new Date(),
      isActive: true,
      isDefault: data.isDefault ?? false,
    });
    this.channels.push(doc);
    return doc;
  }

  public async updateChannelSettings(
    workspaceId: string,
    channelId: string,
    patch: ChannelSettingsPatch,
  ): Promise<IChannelDocument | null> {
    const target = await this.findByIdInWorkspace(workspaceId, channelId);
    if (!target) return null;
    if (patch.isActive !== undefined) target.isActive = patch.isActive;
    if (patch.defaultLanguage !== undefined) target.metadata.defaultLanguage = patch.defaultLanguage;
    if (patch.allocatedDailyUnits !== undefined) {
      target.quotaBudget.allocatedDailyUnits = patch.allocatedDailyUnits;
    }
    return target;
  }

  public async updateChannelCredentials(
    workspaceId: string,
    channelId: string,
    credentials: IChannelDocument['credentials'],
    syncStatus: IChannelDocument['syncStatus'] = 'IDLE',
  ): Promise<IChannelDocument | null> {
    const target = await this.findByIdInWorkspace(workspaceId, channelId);
    if (!target) return null;
    target.credentials = credentials;
    target.syncStatus = syncStatus;
    return target;
  }

  public async markChannelAuthError(
    workspaceId: string,
    channelId: string,
    isActive = false,
  ): Promise<IChannelDocument | null> {
    const target = await this.findByIdInWorkspace(workspaceId, channelId);
    if (!target) return null;
    target.syncStatus = 'ERROR';
    target.isActive = isActive;
    return target;
  }

  public async updateSyncState(
    workspaceId: string,
    channelId: string,
    patch: ChannelSyncStatePatch,
  ): Promise<IChannelDocument | null> {
    const target = await this.findByIdInWorkspace(workspaceId, channelId);
    if (!target) return null;
    target.syncStatus = patch.syncStatus;
    if (patch.lastSyncedAt !== undefined) target.lastSyncedAt = patch.lastSyncedAt;
    if (patch.uploadsPlaylistId !== undefined) target.uploadsPlaylistId = patch.uploadsPlaylistId;
    if (patch.metadata !== undefined) target.metadata = patch.metadata;
    return target;
  }

  public async setDefaultChannel(
    workspaceId: string,
    channelId: string,
  ): Promise<IChannelDocument | null> {
    const target = await this.findByIdInWorkspace(workspaceId, channelId);
    if (!target) return null;
    for (const ch of this.channels) {
      if (ch.workspaceId === workspaceId && !ch.isDeleted) ch.isDefault = false;
    }
    target.isDefault = true;
    return target;
  }

  public async softDeleteChannel(
    workspaceId: string,
    channelId: string,
  ): Promise<IChannelDocument | null> {
    const target = await this.findByIdInWorkspace(workspaceId, channelId);
    if (!target) return null;
    target.isActive = false;
    target.isDefault = false;
    target.isDeleted = true;
    return target;
  }
}

class InMemoryWorkspaceRepository implements IWorkspaceRepository {
  public workspaces: IWorkspaceDocument[] = [];
  public async findById(id: string): Promise<IWorkspaceDocument | null> {
    return this.workspaces.find((w) => String(w._id) === id && !w.isDeleted) ?? null;
  }
  public async findBySlug(slug: string): Promise<IWorkspaceDocument | null> {
    return this.workspaces.find((w) => w.slug === slug && !w.isDeleted) ?? null;
  }
  public async existsBySlug(slug: string): Promise<boolean> {
    return (await this.findBySlug(slug)) !== null;
  }
  public async findAllForUser(userId: string): Promise<IWorkspaceDocument[]> {
    return this.workspaces.filter((w) => !w.isDeleted && w.members.some((m) => m.userId === userId));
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
  public async findById(id: string): Promise<IAuditLogDocument | null> {
    return this.entries.find((e) => String(e._id) === id) ?? null;
  }
  public async findManyByWorkspace(
    workspaceId: string,
    _filter?: AuditLogFilter,
  ): Promise<AuditLogPage> {
    const data = this.entries.filter((e) => e.workspaceId === workspaceId);
    return { data, total: data.length, page: 1, limit: 20, totalPages: 1 };
  }
}

class SequenceGoogleOAuthClient implements IGoogleOAuthClient {
  private readonly channelsByCode = new Map<string, DiscoveredYouTubeChannel>();

  public registerChannel(code: string, channel: DiscoveredYouTubeChannel): void {
    this.channelsByCode.set(code, channel);
  }

  public buildAuthorizationUrl(params: {
    clientId: string;
    redirectUri: string;
    state: string;
  }): string {
    return `https://accounts.google.com/o/oauth2/v2/auth?client_id=${params.clientId}&state=${params.state}`;
  }

  public async exchangeAuthorizationCode(params: {
    code: string;
  }): Promise<GoogleTokenExchangeResponse> {
    return {
      accessToken: `ya29.${params.code}`,
      refreshToken: `1//refresh-${params.code}`,
      expiresInSeconds: 3600,
      scopes: [...YOUTUBE_OAUTH_SCOPES],
    };
  }

  public async refreshAccessToken(): Promise<GoogleTokenExchangeResponse> {
    return {
      accessToken: 'ya29.refreshed',
      expiresInSeconds: 3600,
      scopes: [...YOUTUBE_OAUTH_SCOPES],
    };
  }

  public async revokeToken(): Promise<{ revoked: boolean }> {
    return { revoked: true };
  }

  public async fetchAuthorizedChannels(accessToken: string): Promise<DiscoveredYouTubeChannel[]> {
    const code = accessToken.replace('ya29.', '');
    const channel = this.channelsByCode.get(code);
    return channel ? [channel] : [];
  }
}

describe('Phase 29: Multi-Channel Management per Workspace', () => {
  const encryption = new TokenEncryptionService(
    'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789',
  );

  let channelRepo: InMemoryChannelRepository;
  let wsRepo: InMemoryWorkspaceRepository;
  let auditRepo: InMemoryAuditRepository;
  let oauthClient: SequenceGoogleOAuthClient;
  let testApp: express.Express;

  let starterWsId: string;
  let proWsId: string;
  let adminToken: string;
  let viewerToken: string;

  async function connectMockChannel(wsId: string, code: string, youtubeChannelId: string, title: string) {
    oauthClient.registerChannel(code, {
      youtubeChannelId,
      title,
      description: `${title} description`,
      subscriberCount: 1000,
      videoCount: 25,
      viewCount: 50000,
    });

    const start = await request(testApp)
      .post('/api/v1/youtube/oauth2/connect')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-workspace-id', wsId)
      .send({});
    expect(start.status).toBe(200);

    return request(testApp)
      .get('/api/v1/youtube/oauth2/callback')
      .query({ code, state: start.body.data.state });
  }

  beforeEach(async () => {
    channelRepo = new InMemoryChannelRepository();
    wsRepo = new InMemoryWorkspaceRepository();
    auditRepo = new InMemoryAuditRepository();
    oauthClient = new SequenceGoogleOAuthClient();
    const auditService = new AuditService(auditRepo);

    const oauthService = new YouTubeOAuthService(
      channelRepo,
      oauthClient,
      encryption,
      auditService,
      new InMemoryRateLimitStore(),
      'test_phase29_secret_32_characters_minimum',
      {
        clientId: 'client-id',
        clientSecret: 'client-secret',
        redirectUri: 'http://localhost:4000/api/v1/youtube/oauth2/callback',
      },
      wsRepo,
    );

    const tokenService = new ChannelTokenService(
      channelRepo,
      oauthClient,
      encryption,
      auditService,
      {
        clientId: 'client-id',
        clientSecret: 'client-secret',
        redirectUri: 'http://localhost:4000/api/v1/youtube/oauth2/callback',
      },
    );
    const chService = new ChannelService(channelRepo, wsRepo, auditService, tokenService);

    const adminUser = 'usr-admin-1';
    const viewerUser = 'usr-viewer-2';

    const starterWs = await wsRepo.createWorkspace({
      name: 'Starter Workspace',
      slug: 'starter-ws',
      tier: SubscriptionTier.STARTER,
      ownerId: adminUser,
      members: [
        { userId: adminUser, role: UserRole.ADMIN, joinedAt: new Date() },
        { userId: viewerUser, role: UserRole.VIEWER, joinedAt: new Date() },
      ],
      quotaConfig: { dailyQuotaLimit: 10000, reservedUploadQuota: 6000, circuitBreakerPercent: 85 },
    });
    const proWs = await wsRepo.createWorkspace({
      name: 'Pro Agency',
      slug: 'pro-agency',
      tier: SubscriptionTier.PRO,
      ownerId: adminUser,
      members: [
        { userId: adminUser, role: UserRole.ADMIN, joinedAt: new Date() },
        { userId: viewerUser, role: UserRole.VIEWER, joinedAt: new Date() },
      ],
      quotaConfig: { dailyQuotaLimit: 10000, reservedUploadQuota: 6000, circuitBreakerPercent: 85 },
    });

    starterWsId = String(starterWs._id);
    proWsId = String(proWs._id);

    adminToken = signAccessToken({ sub: adminUser, email: 'admin@yt.dev', role: UserRole.ADMIN });
    viewerToken = signAccessToken({ sub: viewerUser, email: 'viewer@yt.dev', role: UserRole.VIEWER });

    testApp = express();
    testApp.use(express.json());
    testApp.use(requestIdMiddleware);
    testApp.use(
      '/api/v1/youtube',
      createYouTubeRouter(
        new YouTubeOAuthController(oauthService),
        createRequireWorkspaceMember(wsRepo),
        new ChannelController(chService),
      ),
    );
    testApp.use(errorMiddleware);
  });

  it('enforces subscription tier channel limits (STARTER=1, PRO=5) while permitting reconnection of existing channel', async () => {
    const ch1 = await connectMockChannel(
      starterWsId,
      'code-s1',
      'UC1111111111111111111111',
      'Starter Primary',
    );
    expect(ch1.status).toBe(201);
    expect(ch1.body.data.channel.isDefault).toBe(true);

    // Reconnecting the exact same channel succeeds even on STARTER cap
    const reconnect = await connectMockChannel(
      starterWsId,
      'code-s1-reauth',
      'UC1111111111111111111111',
      'Starter Primary Updated',
    );
    expect(reconnect.status).toBe(201);
    expect(reconnect.body.data.channel.metadata.title).toBe('Starter Primary Updated');

    // Second distinct channel on STARTER tier is blocked with 403 CHANNEL_LIMIT_REACHED
    const blockedSecond = await connectMockChannel(
      starterWsId,
      'code-s2',
      'UC2222222222222222222222',
      'Starter Extra',
    );
    expect(blockedSecond.status).toBe(403);
    expect(blockedSecond.body.error.code).toBe('CHANNEL_LIMIT_REACHED');

    // PRO tier permits multiple channels (1 -> isDefault=true, 2 -> isDefault=false)
    const pro1 = await connectMockChannel(proWsId, 'code-p1', 'UC3333333333333333333333', 'Pro One');
    const pro2 = await connectMockChannel(proWsId, 'code-p2', 'UC4444444444444444444444', 'Pro Two');
    expect(pro1.status).toBe(201);
    expect(pro2.status).toBe(201);
    expect(pro1.body.data.channel.isDefault).toBe(true);
    expect(pro2.body.data.channel.isDefault).toBe(false);
  });

  it('supports listing, settings updates, default channel switching, automatic default promotion on disconnect, and tenant/RBAC isolation', async () => {
    const ch1Res = await connectMockChannel(
      proWsId,
      'code-m1',
      'UC5555555555555555555555',
      'Channel Alpha',
    );
    const ch2Res = await connectMockChannel(
      proWsId,
      'code-m2',
      'UC6666666666666666666666',
      'Channel Beta',
    );
    const ch1Id = ch1Res.body.data.channel.id as string;
    const ch2Id = ch2Res.body.data.channel.id as string;

    // VIEWER can list and inspect channels
    const listViewer = await request(testApp)
      .get('/api/v1/youtube/channels')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', proWsId);
    expect(listViewer.status).toBe(200);
    expect(listViewer.body.data.channels).toHaveLength(2);
    expect(listViewer.body.data.summary).toEqual({
      total: 2,
      activeCount: 2,
      defaultChannelId: ch1Id,
      limit: 5,
      tier: SubscriptionTier.PRO,
    });

    // VIEWER cannot mutate channels
    const viewerSwitch = await request(testApp)
      .post(`/api/v1/youtube/channels/${ch2Id}/default`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', proWsId);
    expect(viewerSwitch.status).toBe(403);

    // Cross-workspace tenant isolation: querying proWs channel from starterWs returns 404
    const crossTenant = await request(testApp)
      .get(`/api/v1/youtube/channels/${ch1Id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-workspace-id', starterWsId);
    expect(crossTenant.status).toBe(404);

    // ADMIN updates settings on Channel Beta & switches default to Channel Beta
    const patchRes = await request(testApp)
      .patch(`/api/v1/youtube/channels/${ch2Id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-workspace-id', proWsId)
      .send({ defaultLanguage: 'es', allocatedDailyUnits: 8000 });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.data.channel.metadata.defaultLanguage).toBe('es');
    expect(patchRes.body.data.channel.quotaBudget.allocatedDailyUnits).toBe(8000);

    const switchRes = await request(testApp)
      .post(`/api/v1/youtube/channels/${ch2Id}/default`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-workspace-id', proWsId);
    expect(switchRes.status).toBe(200);
    expect(switchRes.body.data.channel.isDefault).toBe(true);

    // Disconnecting current default (Channel Beta) auto-promotes Channel Alpha
    const deleteRes = await request(testApp)
      .delete(`/api/v1/youtube/channels/${ch2Id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-workspace-id', proWsId);
    expect(deleteRes.status).toBe(200);
    expect(deleteRes.body.data.disconnected).toBe(true);
    expect(deleteRes.body.data.newDefaultChannelId).toBe(ch1Id);

    const afterDisconnect = await request(testApp)
      .get('/api/v1/youtube/channels')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-workspace-id', proWsId);
    expect(afterDisconnect.body.data.channels).toHaveLength(1);
    expect(afterDisconnect.body.data.summary.defaultChannelId).toBe(ch1Id);

    // Audit trail recorded CONNECT, UPDATE, and DISCONNECT events
    const actions = auditRepo.entries.map((e) => e.action);
    expect(actions).toContain(AuditAction.CONNECT);
    expect(actions).toContain(AuditAction.UPDATE);
    expect(actions).toContain(AuditAction.DISCONNECT);
  });
});
