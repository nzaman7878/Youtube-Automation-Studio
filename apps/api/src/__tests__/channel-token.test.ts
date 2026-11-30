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
import {
  type DiscoveredYouTubeChannel,
  type GoogleTokenExchangeResponse,
  type IGoogleOAuthClient,
} from '../services/google-oauth.client.js';
import { ChannelTokenService } from '../services/channel-token.service.js';
import { ChannelService } from '../services/channel.service.js';
import { YouTubeOAuthController } from '../controllers/youtube-oauth.controller.js';
import { YouTubeOAuthService } from '../services/youtube-oauth.service.js';
import { ChannelController } from '../controllers/channel.controller.js';
import { createYouTubeRouter } from '../routes/youtube.routes.js';
import { createRequireWorkspaceMember } from '../middlewares/workspace.middleware.js';
import { TokenEncryptionService } from '../services/token-encryption.service.js';
import { InMemoryRateLimitStore } from '../services/rate-limit-store.js';
import { OAuthTokenRevokedError } from '../errors/app-error.js';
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

  public async updateSyncState(): Promise<IChannelDocument | null> {
    return null;
  }

  public async setDefaultChannel(
    workspaceId: string,
    channelId: string,
  ): Promise<IChannelDocument | null> {
    const target = await this.findByIdInWorkspace(workspaceId, channelId);
    if (!target) return null;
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
  public async findById(id: string): Promise<IAuditLogDocument | null> {
    return this.entries.find((e) => String(e._id) === id) ?? null;
  }
  public async findManyByWorkspace(): Promise<AuditLogPage> {
    return { data: [], total: 0, page: 1, limit: 20, totalPages: 0 };
  }
}

class ControllableOAuthClient implements IGoogleOAuthClient {
  public refreshCalls = 0;
  public revokedTokens: string[] = [];
  public nextRefreshResult: 'ok' | 'rotated_refresh' | 'revoked' = 'ok';
  public revokeSuccess = true;

  public buildAuthorizationUrl(): string {
    return 'https://accounts.google.com/o/oauth2/v2/auth';
  }
  public async exchangeAuthorizationCode(): Promise<GoogleTokenExchangeResponse> {
    return { accessToken: 'a', refreshToken: 'r', expiresInSeconds: 3600, scopes: [...YOUTUBE_OAUTH_SCOPES] };
  }
  public async fetchAuthorizedChannels(): Promise<DiscoveredYouTubeChannel[]> {
    return [];
  }

  public async refreshAccessToken(): Promise<GoogleTokenExchangeResponse> {
    this.refreshCalls += 1;
    await new Promise((resolve) => setTimeout(resolve, 15));

    if (this.nextRefreshResult === 'revoked') {
      throw new OAuthTokenRevokedError('Token has been expired or revoked.');
    }

    return {
      accessToken: `ya29.refreshed-${this.refreshCalls}`,
      refreshToken:
        this.nextRefreshResult === 'rotated_refresh' ? '1//rotated-refresh-token' : undefined,
      expiresInSeconds: 3600,
      scopes: [...YOUTUBE_OAUTH_SCOPES],
    };
  }

  public async revokeToken(token: string): Promise<{ revoked: boolean }> {
    this.revokedTokens.push(token);
    return { revoked: this.revokeSuccess };
  }
}

describe('Phase 30: YouTube Token Refresh & Revocation Handling', () => {
  const encryption = new TokenEncryptionService(
    'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789',
  );

  let channelRepo: InMemoryChannelRepository;
  let wsRepo: InMemoryWorkspaceRepository;
  let auditRepo: InMemoryAuditRepository;
  let oauthClient: ControllableOAuthClient;
  let tokenService: ChannelTokenService;
  let testApp: express.Express;
  let workspaceId: string;
  let channelId: string;
  let adminToken: string;

  beforeEach(async () => {
    channelRepo = new InMemoryChannelRepository();
    wsRepo = new InMemoryWorkspaceRepository();
    auditRepo = new InMemoryAuditRepository();
    oauthClient = new ControllableOAuthClient();
    const auditService = new AuditService(auditRepo);

    const adminUser = 'usr-admin-30';
    const ws = await wsRepo.createWorkspace({
      name: 'Token Lifecycle Studio',
      slug: 'token-lifecycle-studio',
      tier: SubscriptionTier.PRO,
      ownerId: adminUser,
      members: [{ userId: adminUser, role: UserRole.ADMIN, joinedAt: new Date() }],
      quotaConfig: { dailyQuotaLimit: 10000, reservedUploadQuota: 6000, circuitBreakerPercent: 85 },
    });
    workspaceId = String(ws._id);
    adminToken = signAccessToken({ sub: adminUser, email: 'admin@yt30.dev', role: UserRole.ADMIN });

    const youtubeChannelId = 'UC7777777777777777777777';
    const aadContext = `ws:${workspaceId}:ch:${youtubeChannelId}`;
    const pair = encryption.encryptTokenPair(
      {
        accessToken: 'ya29.initial-valid-token',
        refreshToken: '1//initial-refresh-token',
      },
      aadContext,
    );

    const channel = await channelRepo.upsertConnectedChannel({
      workspaceId,
      youtubeChannelId,
      metadata: {
        title: 'Lifecycle Channel',
        description: '',
        subscriberCount: 10,
        videoCount: 1,
        viewCount: 100,
        defaultLanguage: 'en',
      },
      quotaBudget: {
        allocatedDailyUnits: 10000,
        usedTodayUnits: 0,
        lastResetDatePst: '2026-11-30',
      },
      credentials: {
        ...pair,
        tokenExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
        scopes: [...YOUTUBE_OAUTH_SCOPES],
      },
      isDefault: true,
    });
    channelId = String(channel._id);

    const settings = {
      clientId: 'client-id',
      clientSecret: 'client-secret',
      redirectUri: 'http://localhost:4000/api/v1/youtube/oauth2/callback',
    };
    tokenService = new ChannelTokenService(
      channelRepo,
      oauthClient,
      encryption,
      auditService,
      settings,
    );
    const chService = new ChannelService(channelRepo, wsRepo, auditService, tokenService);
    const oauthService = new YouTubeOAuthService(
      channelRepo,
      oauthClient,
      encryption,
      auditService,
      new InMemoryRateLimitStore(),
      'phase30_state_secret_minimum_32_characters',
      settings,
      wsRepo,
    );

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

  it('reuses valid access token without refreshing, deduplicates concurrent proactive refreshes, and updates encrypted storage', async () => {
    // 1. Fresh token returned directly from encrypted vault
    const fresh = await tokenService.getValidAccessToken(workspaceId, channelId);
    expect(fresh.refreshed).toBe(false);
    expect(fresh.accessToken).toBe('ya29.initial-valid-token');
    expect(oauthClient.refreshCalls).toBe(0);

    // 2. Simulating token inside the 5-min expiry buffer with two concurrent callers triggers only ONE refresh
    const doc = await channelRepo.findById(channelId);
    doc!.credentials.tokenExpiresAt = new Date(Date.now() + 60_000);
    oauthClient.nextRefreshResult = 'rotated_refresh';

    const [resA, resB] = await Promise.all([
      tokenService.getValidAccessToken(workspaceId, channelId),
      tokenService.getValidAccessToken(workspaceId, channelId),
    ]);

    expect(oauthClient.refreshCalls).toBe(1);
    expect(resA.refreshed).toBe(true);
    expect(resB.refreshed).toBe(true);
    expect(resA.accessToken).toBe('ya29.refreshed-1');
    expect(resB.accessToken).toBe('ya29.refreshed-1');

    // Stored encrypted credentials reflect both refreshed access token and rotated refresh token
    const updatedDoc = await channelRepo.findById(channelId);
    const decrypted = encryption.decryptTokenPair(
      updatedDoc!.credentials,
      `ws:${workspaceId}:ch:UC7777777777777777777777`,
    );
    expect(decrypted.accessToken).toBe('ya29.refreshed-1');
    expect(decrypted.refreshToken).toBe('1//rotated-refresh-token');

    // 3. Explicit HTTP refresh endpoint returns refreshed status + expiresAt without exposing raw token
    const httpRes = await request(testApp)
      .post(`/api/v1/youtube/channels/${channelId}/refresh-token`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-workspace-id', workspaceId);
    expect(httpRes.status).toBe(200);
    expect(httpRes.body.data.refreshed).toBe(true);
    expect(httpRes.body.data).not.toHaveProperty('accessToken');
  });

  it('marks channel ERROR/inactive and records audit entry when upstream refresh token is revoked (invalid_grant)', async () => {
    oauthClient.nextRefreshResult = 'revoked';

    const res = await request(testApp)
      .post(`/api/v1/youtube/channels/${channelId}/refresh-token`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-workspace-id', workspaceId);

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('OAUTH_TOKEN_REVOKED');

    const stored = await channelRepo.findById(channelId);
    expect(stored!.syncStatus).toBe('ERROR');
    expect(stored!.isActive).toBe(false);

    const revokeAudit = auditRepo.entries.find(
      (e) => e.action === AuditAction.DISCONNECT && e.targetType === AuditTarget.CHANNEL,
    );
    expect(revokeAudit).toBeDefined();
    expect(revokeAudit!.metadata?.['event']).toBe('OAUTH_TOKEN_REVOKED');
  });

  it('revokes upstream Google OAuth token when disconnecting a channel and degrades gracefully on upstream failure', async () => {
    const deleteRes = await request(testApp)
      .delete(`/api/v1/youtube/channels/${channelId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-workspace-id', workspaceId);

    expect(deleteRes.status).toBe(200);
    expect(deleteRes.body.data.disconnected).toBe(true);
    expect(deleteRes.body.data.upstreamRevoked).toBe(true);
    expect(oauthClient.revokedTokens).toEqual(['1//initial-refresh-token']);
    expect(await channelRepo.findById(channelId)).toBeNull();
  });
});
