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
import { type IWorkspaceRepository, type CreateWorkspaceRecord } from '../repositories/workspace.repository.js';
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
import { YouTubeOAuthController } from '../controllers/youtube-oauth.controller.js';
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
    return this.channels.filter(
      (c) => c.workspaceId === workspaceId && !c.isDeleted && (includeInactive || c.isActive),
    );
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
      existing.uploadsPlaylistId = data.uploadsPlaylistId;
      existing.credentials = data.credentials;
      existing.isActive = true;
      existing.syncStatus = data.syncStatus ?? 'IDLE';
      existing.lastSyncedAt = new Date();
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

class MockGoogleOAuthClient implements IGoogleOAuthClient {
  public buildAuthorizationUrl(params: {
    clientId: string;
    redirectUri: string;
    state: string;
    scopes?: readonly string[];
  }): string {
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.searchParams.set('client_id', params.clientId);
    url.searchParams.set('redirect_uri', params.redirectUri);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', (params.scopes ?? YOUTUBE_OAUTH_SCOPES).join(' '));
    url.searchParams.set('access_type', 'offline');
    url.searchParams.set('prompt', 'consent');
    url.searchParams.set('state', params.state);
    return url.toString();
  }

  public async exchangeAuthorizationCode(_params: {
    code: string;
    redirectUri: string;
    clientId: string;
    clientSecret: string;
  }): Promise<GoogleTokenExchangeResponse> {
    return {
      accessToken: 'ya29.mock-access-token',
      refreshToken: '1//0g-mock-refresh-token',
      expiresInSeconds: 3600,
      scopes: [...YOUTUBE_OAUTH_SCOPES],
    };
  }

  public async refreshAccessToken(): Promise<GoogleTokenExchangeResponse> {
    return {
      accessToken: 'ya29.mock-refreshed-access-token',
      expiresInSeconds: 3600,
      scopes: [...YOUTUBE_OAUTH_SCOPES],
    };
  }

  public async revokeToken(): Promise<{ revoked: boolean }> {
    return { revoked: true };
  }

  public async fetchAuthorizedChannels(_accessToken: string): Promise<DiscoveredYouTubeChannel[]> {
    return [
      {
        youtubeChannelId: 'UC_x5XG1OV2P6uZZ5FSM9Ttw',
        title: 'Aura Tech Lab',
        description: 'Official automation test channel',
        customUrl: '@auratechlab',
        thumbnailUrl: 'https://yt3.ggpht.com/example.jpg',
        country: 'US',
        defaultLanguage: 'en',
        subscriberCount: 125000,
        videoCount: 240,
        viewCount: 8400000,
        uploadsPlaylistId: 'UU_x5XG1OV2P6uZZ5FSM9Ttw',
      },
    ];
  }
}

describe('Phase 28: YouTube OAuth 2.0 Channel Connect Flow', () => {
  const encryption = new TokenEncryptionService(
    'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789',
  );
  let channelRepo: InMemoryChannelRepository;
  let wsRepo: InMemoryWorkspaceRepository;
  let auditRepo: InMemoryAuditRepository;
  let oauthService: YouTubeOAuthService;
  let testApp: express.Express;
  let workspaceId: string;
  let adminToken: string;
  let editorToken: string;

  beforeEach(async () => {
    channelRepo = new InMemoryChannelRepository();
    wsRepo = new InMemoryWorkspaceRepository();
    auditRepo = new InMemoryAuditRepository();
    const auditService = new AuditService(auditRepo);
    const store = new InMemoryRateLimitStore();

    oauthService = new YouTubeOAuthService(
      channelRepo,
      new MockGoogleOAuthClient(),
      encryption,
      auditService,
      store,
      'test_oauth_state_secret_at_least_32_characters_long',
      {
        clientId: 'test-client-id.apps.googleusercontent.com',
        clientSecret: 'test-client-secret',
        redirectUri: 'http://localhost:4000/api/v1/youtube/oauth2/callback',
      },
      wsRepo,
    );

    const adminUserId = 'usr-admin-1';
    const editorUserId = 'usr-editor-2';

    const ws = await wsRepo.createWorkspace({
      name: 'Creator Network',
      slug: 'creator-network',
      tier: SubscriptionTier.PRO,
      ownerId: adminUserId,
      members: [
        { userId: adminUserId, role: UserRole.ADMIN, joinedAt: new Date() },
        { userId: editorUserId, role: UserRole.EDITOR, joinedAt: new Date() },
      ],
      quotaConfig: {
        dailyQuotaLimit: 10000,
        reservedUploadQuota: 6000,
        circuitBreakerPercent: 85,
      },
    });
    workspaceId = String(ws._id);

    adminToken = signAccessToken({
      sub: adminUserId,
      email: 'admin@ytstudio.dev',
      role: UserRole.ADMIN,
    });
    editorToken = signAccessToken({
      sub: editorUserId,
      email: 'editor@ytstudio.dev',
      role: UserRole.EDITOR,
    });

    testApp = express();
    testApp.use(express.json());
    testApp.use(requestIdMiddleware);
    testApp.use(
      '/api/v1/youtube',
      createYouTubeRouter(
        new YouTubeOAuthController(oauthService),
        createRequireWorkspaceMember(wsRepo),
      ),
    );
    testApp.use(errorMiddleware);
  });

  it('requires CHANNEL_CONNECT RBAC permission to initiate OAuth and generates offline consent URL with signed state', async () => {
    // EDITOR cannot connect a YouTube channel
    const forbidden = await request(testApp)
      .post('/api/v1/youtube/oauth2/connect')
      .set('Authorization', `Bearer ${editorToken}`)
      .set('x-workspace-id', workspaceId)
      .send({});
    expect(forbidden.status).toBe(403);

    // ADMIN initiates OAuth flow
    const res = await request(testApp)
      .post('/api/v1/youtube/oauth2/connect')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-workspace-id', workspaceId)
      .send({});

    expect(res.status).toBe(200);
    expect(res.body.data.state).toContain('.');
    const authUrl = new URL(res.body.data.authorizationUrl as string);
    expect(authUrl.origin).toBe('https://accounts.google.com');
    expect(authUrl.searchParams.get('access_type')).toBe('offline');
    expect(authUrl.searchParams.get('prompt')).toBe('consent');
    expect(authUrl.searchParams.get('state')).toBe(res.body.data.state);
    expect(authUrl.searchParams.get('scope')).toContain('youtube.upload');
  });

  it('completes OAuth callback, encrypts tokens with AES-256-GCM AAD, strips secrets from API DTO, and records audit log', async () => {
    const startRes = await request(testApp)
      .post('/api/v1/youtube/oauth2/connect')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-workspace-id', workspaceId)
      .send({});
    const state = startRes.body.data.state as string;

    const cbRes = await request(testApp)
      .get('/api/v1/youtube/oauth2/callback')
      .query({ code: '4/0AcvD_mock_auth_code', state });

    expect(cbRes.status).toBe(201);
    const channelDto = cbRes.body.data.channel as Record<string, unknown>;
    expect(channelDto['youtubeChannelId']).toBe('UC_x5XG1OV2P6uZZ5FSM9Ttw');
    expect(channelDto['workspaceId']).toBe(workspaceId);
    // Credentials must NEVER appear in API JSON response
    expect(channelDto).not.toHaveProperty('credentials');

    // Stored Mongoose record contains AAD-bound AES-256-GCM encrypted credentials
    expect(channelRepo.channels).toHaveLength(1);
    const stored = channelRepo.channels[0]!;
    const aadContext = `ws:${workspaceId}:ch:UC_x5XG1OV2P6uZZ5FSM9Ttw`;
    const decrypted = encryption.decryptTokenPair(
      {
        accessTokenEncrypted: stored.credentials.accessTokenEncrypted,
        refreshTokenEncrypted: stored.credentials.refreshTokenEncrypted,
      },
      aadContext,
    );
    expect(decrypted.accessToken).toBe('ya29.mock-access-token');
    expect(decrypted.refreshToken).toBe('1//0g-mock-refresh-token');

    // Audit log recorded cleanly
    expect(auditRepo.entries).toHaveLength(1);
    expect(auditRepo.entries[0]!.action).toBe(AuditAction.CONNECT);
    expect(auditRepo.entries[0]!.targetType).toBe(AuditTarget.CHANNEL);
    expect(auditRepo.entries[0]!.targetId).toBe('UC_x5XG1OV2P6uZZ5FSM9Ttw');

    // Replaying the same state nonce must fail cleanly
    const replayRes = await request(testApp)
      .get('/api/v1/youtube/oauth2/callback')
      .query({ code: '4/0AcvD_mock_auth_code', state });
    expect(replayRes.status).toBe(400);
    expect(replayRes.body.error.message).toContain('already been used');
  });

  it('rejects tampered state, OAuth denial error, missing Google config, and cross-user SPA callback exchange', async () => {
    const startRes = await request(testApp)
      .post('/api/v1/youtube/oauth2/connect')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-workspace-id', workspaceId)
      .send({});
    const validState = startRes.body.data.state as string;

    // 1. Tampered state
    const tampered = await request(testApp)
      .get('/api/v1/youtube/oauth2/callback')
      .query({ code: 'code-1', state: `${validState}tampered` });
    expect(tampered.status).toBe(400);

    // 2. User denied consent on Google screen
    const denied = await request(testApp)
      .get('/api/v1/youtube/oauth2/callback')
      .query({ error: 'access_denied', error_description: 'User closed dialog' });
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe('OAUTH_AUTHORIZATION_DENIED');

    // 3. Cross-user SPA exchange attempt blocked
    const otherAdminToken = signAccessToken({
      sub: 'usr-other-admin',
      email: 'other@ytstudio.dev',
      role: UserRole.OWNER,
    });
    const crossUser = await request(testApp)
      .post('/api/v1/youtube/oauth2/callback')
      .set('Authorization', `Bearer ${otherAdminToken}`)
      .set('x-workspace-id', workspaceId)
      .send({ code: 'code-1', state: validState });
    expect(crossUser.status).toBe(403);

    // 4. Unconfigured Google credentials throw explicit 400 GOOGLE_OAUTH_NOT_CONFIGURED
    const unconfiguredService = new YouTubeOAuthService(
      channelRepo,
      new MockGoogleOAuthClient(),
      encryption,
      new AuditService(auditRepo),
      new InMemoryRateLimitStore(),
      'secret',
      { redirectUri: 'http://localhost:4000/api/v1/youtube/oauth2/callback' },
    );
    expect(() => unconfiguredService.initiateConnect(workspaceId, 'usr-admin-1')).toThrowError(
      /not configured/i,
    );
  });
});
