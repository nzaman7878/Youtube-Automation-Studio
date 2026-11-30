import { describe, it, expect, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import {
  AuditAction,
  AuditTarget,
  QuotaConstants,
  SubscriptionTier,
  UserRole,
  type UpdateWorkspaceInput,
  type WorkspaceQuotaConfig,
} from '@yt-studio/shared';
import { WorkspaceModel, type IWorkspaceDocument } from '../models/workspace.model.js';
import {
  type CreateWorkspaceRecord,
  type IWorkspaceRepository,
} from '../repositories/workspace.repository.js';
import { ChannelModel, type IChannelDocument } from '../models/channel.model.js';
import {
  type ChannelSettingsPatch,
  type IChannelRepository,
  type UpsertConnectedChannelRecord,
} from '../repositories/channel.repository.js';
import { AuditLogModel, type IAuditLogDocument } from '../models/audit-log.model.js';
import {
  type AuditLogPage,
  type CreateAuditLogRecord,
  type IAuditLogRepository,
} from '../repositories/audit-log.repository.js';
import { AuditService } from '../services/audit.service.js';
import { InMemoryQuotaStore, RedisQuotaStore, type RedisQuotaClientLike } from '../services/quota-store.js';
import {
  QuotaTrackerService,
  getNextPacificMidnightIso,
} from '../services/quota-tracker.service.js';
import { YouTubeClientService } from '../services/youtube-client.service.js';
import {
  type AccessTokenResolution,
  type IChannelTokenService,
} from '../services/channel-token.service.js';
import { QuotaController } from '../controllers/quota.controller.js';
import { createYouTubeRouter } from '../routes/youtube.routes.js';
import { youTubeOAuthController } from '../controllers/youtube-oauth.controller.js';
import { channelController } from '../controllers/channel.controller.js';
import { createRequireWorkspaceMember } from '../middlewares/workspace.middleware.js';
import { QuotaExceededError } from '../errors/app-error.js';
import { signAccessToken } from '../utils/jwt.js';
import { requestIdMiddleware } from '../middlewares/request-id.middleware.js';
import { errorMiddleware } from '../middlewares/error.middleware.js';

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
  public async updateWorkspace(
    id: string,
    update: UpdateWorkspaceInput,
  ): Promise<IWorkspaceDocument | null> {
    const ws = await this.findById(id);
    if (!ws) return null;
    if (update.name !== undefined) ws.name = update.name;
    if (update.quotaConfig !== undefined) ws.quotaConfig = update.quotaConfig;
    return ws;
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
  public async listByWorkspace(workspaceId: string): Promise<IChannelDocument[]> {
    return this.channels.filter((c) => c.workspaceId === workspaceId && !c.isDeleted);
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
  public async updateSyncState(): Promise<IChannelDocument | null> {
    return null;
  }
  public async setDefaultChannel(): Promise<IChannelDocument | null> {
    return null;
  }
  public async softDeleteChannel(): Promise<IChannelDocument | null> {
    return null;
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

class MockRedisQuotaClient implements RedisQuotaClientLike {
  private readonly values = new Map<string, number>();
  private readonly cbSet = new Set<string>();

  public async eval(
    _script: string,
    _numkeys: number,
    ...args: Array<string | number>
  ): Promise<unknown> {
    const wsKey = String(args[0]);
    const chKey = String(args[1]);
    const cost = Number(args[2]);
    const maxAllowed = Number(args[3]);
    const hasChannel = Number(args[5]) === 1;

    const currWs = this.values.get(wsKey) ?? 0;
    const currCh = hasChannel ? (this.values.get(chKey) ?? 0) : 0;
    if (currWs + cost > maxAllowed) {
      return [0, currWs, currCh];
    }
    const nextWs = currWs + cost;
    this.values.set(wsKey, nextWs);
    const nextCh = hasChannel ? currCh + cost : 0;
    if (hasChannel) this.values.set(chKey, nextCh);
    return [1, nextWs, nextCh];
  }

  public async get(key: string): Promise<string | null> {
    const val = this.values.get(key);
    return val !== undefined ? String(val) : null;
  }

  public async set(key: string): Promise<unknown> {
    if (this.cbSet.has(key)) return null;
    this.cbSet.add(key);
    return 'OK';
  }
}

const stubTokenService: IChannelTokenService = {
  getValidAccessToken: async (): Promise<AccessTokenResolution> => ({
    accessToken: 'ya29.test',
    expiresAt: new Date(Date.now() + 3600_000),
    refreshed: false,
  }),
  handleUpstreamAuthFailure: async () => {
    throw new Error('unexpected');
  },
  revokeChannelTokens: async () => ({ upstreamRevoked: true }),
};

describe('Phase 32: Workspace YouTube Quota Tracker & Circuit Breaker', () => {
  let quotaStore: InMemoryQuotaStore;
  let wsRepo: InMemoryWorkspaceRepository;
  let channelRepo: InMemoryChannelRepository;
  let auditRepo: InMemoryAuditRepository;
  let quotaService: QuotaTrackerService;
  let testApp: express.Express;

  let workspaceId: string;
  let channelId: string;
  let adminToken: string;
  let editorToken: string;

  beforeEach(async () => {
    quotaStore = new InMemoryQuotaStore();
    wsRepo = new InMemoryWorkspaceRepository();
    channelRepo = new InMemoryChannelRepository();
    auditRepo = new InMemoryAuditRepository();
    const auditService = new AuditService(auditRepo);

    const adminUser = 'usr-admin-32';
    const editorUser = 'usr-editor-32';
    const ws = await wsRepo.createWorkspace({
      name: 'Quota Studio',
      slug: 'quota-studio',
      tier: SubscriptionTier.PRO,
      ownerId: adminUser,
      members: [
        { userId: adminUser, role: UserRole.ADMIN, joinedAt: new Date() },
        { userId: editorUser, role: UserRole.EDITOR, joinedAt: new Date() },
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
      youtubeChannelId: 'UC8888888888888888888888',
      metadata: {
        title: 'Main Tech Channel',
        description: '',
        subscriberCount: 5000,
        videoCount: 40,
        viewCount: 100000,
        defaultLanguage: 'en',
      },
      quotaBudget: {
        allocatedDailyUnits: 10000,
        usedTodayUnits: 0,
        lastResetDatePst: '2026-11-30',
      },
      credentials: {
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
        scopes: ['https://www.googleapis.com/auth/youtube.readonly'],
      },
      isDefault: true,
    });
    channelId = String(ch._id);

    quotaService = new QuotaTrackerService(quotaStore, wsRepo, channelRepo, auditService);
    adminToken = signAccessToken({ sub: adminUser, email: 'admin@q.dev', role: UserRole.ADMIN });
    editorToken = signAccessToken({ sub: editorUser, email: 'editor@q.dev', role: UserRole.EDITOR });

    testApp = express();
    testApp.use(express.json());
    testApp.use(requestIdMiddleware);
    testApp.use(
      '/api/v1/youtube',
      createYouTubeRouter(
        youTubeOAuthController,
        createRequireWorkspaceMember(wsRepo),
        channelController,
        new QuotaController(quotaService),
      ),
    );
    testApp.use(errorMiddleware);
  });

  it('protects upload reservation for CRITICAL_UPLOAD while tripping standard calls and auditing CIRCUIT_BREAKER_TRIGGERED', async () => {
    const fixedNow = new Date('2026-11-30T18:00:00.000Z');
    const nextReset = getNextPacificMidnightIso(fixedNow);
    expect(nextReset).toBe('2026-12-01T08:00:00.000Z'); // Midnight PST (UTC-8)

    // General limit = min(8500, 10000 - 6000) = 4000 units
    const stdFirst = await quotaService.consume({
      workspaceId,
      channelId,
      cost: 3500,
      priority: 'STANDARD',
      now: fixedNow,
    });
    expect(stdFirst.usedUnits).toBe(3500);

    // Next 600-unit standard call would cross general budget (3500+600=4100 > 4000) and trips circuit breaker
    await expect(
      quotaService.consume({
        workspaceId,
        channelId,
        cost: 600,
        priority: 'STANDARD',
        operation: 'analytics.sync',
        now: fixedNow,
      }),
    ).rejects.toThrowError(QuotaExceededError);

    // High-priority upload (1,600 units) CAN still use reserved upload budget (up to 10,000)
    const up1 = await quotaService.consume({
      workspaceId,
      channelId,
      cost: QuotaConstants.COST_VIDEO_UPLOAD,
      priority: 'CRITICAL_UPLOAD',
      operation: 'videos.insert',
      now: fixedNow,
    });
    expect(up1.usedUnits).toBe(5100);
    expect(up1.circuitBreakerOpen).toBe(false);

    // Additional uploads push past 85% (8,500) -> circuitBreakerOpen becomes true cleanly
    const up2 = await quotaService.consume({
      workspaceId,
      channelId,
      cost: 3500,
      priority: 'CRITICAL_UPLOAD',
      now: fixedNow,
    });
    expect(up2.usedUnits).toBe(8600);
    expect(up2.circuitBreakerOpen).toBe(true);

    // Exhausting daily ceiling (8600 + 1600 = 10200 > 10000) rejects even CRITICAL_UPLOAD
    await expect(
      quotaService.consume({
        workspaceId,
        channelId,
        cost: QuotaConstants.COST_VIDEO_UPLOAD,
        priority: 'CRITICAL_UPLOAD',
        now: fixedNow,
      }),
    ).rejects.toThrowError(QuotaExceededError);

    // Circuit breaker audit event was recorded once for the PST day
    const breakerAudits = auditRepo.entries.filter(
      (e) =>
        e.action === AuditAction.CIRCUIT_BREAKER_TRIGGERED &&
        e.targetType === AuditTarget.QUOTA,
    );
    expect(breakerAudits).toHaveLength(1);
  });

  it('integrates directly with YouTubeClientService to abort over-budget calls BEFORE calling fetch', async () => {
    let fetchInvocations = 0;
    const ytClient = new YouTubeClientService(stubTokenService, {
      fetchFn: async () => {
        fetchInvocations += 1;
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
      sleepFn: async () => {},
      quotaHook: quotaService,
    });

    // Update budget to tiny daily limit for clean boundary check
    await wsRepo.updateWorkspace(workspaceId, {
      quotaConfig: { dailyQuotaLimit: 100, reservedUploadQuota: 50, circuitBreakerPercent: 85 },
    });

    const first = await ytClient.get({
      path: '/videos',
      workspaceId,
      channelId,
      quotaCost: 50,
    });
    expect(first.status).toBe(200);
    expect(fetchInvocations).toBe(1);

    // Next 100-unit search call exceeds general budget -> blocked BEFORE hitting network fetch
    await expect(
      ytClient.get({
        path: '/search',
        workspaceId,
        channelId,
        quotaCost: QuotaConstants.COST_SEARCH,
      }),
    ).rejects.toThrowError(QuotaExceededError);
    expect(fetchInvocations).toBe(1);
  });

  it('supports atomic RedisQuotaStore and workspace quota status/budget HTTP endpoints with RBAC', async () => {
    // 1. Atomic RedisQuotaStore parity check
    const redisStore = new RedisQuotaStore(new MockRedisQuotaClient());
    const ok = await redisStore.tryConsume({
      workspaceId: 'ws-r1',
      datePst: '2026-11-30',
      cost: 80,
      maxAllowedUnits: 100,
      channelId: 'ch-r1',
    });
    const over = await redisStore.tryConsume({
      workspaceId: 'ws-r1',
      datePst: '2026-11-30',
      cost: 30,
      maxAllowedUnits: 100,
      channelId: 'ch-r1',
    });
    expect(ok).toEqual({ allowed: true, usedUnits: 80, channelUsedUnits: 80 });
    expect(over).toEqual({ allowed: false, usedUnits: 80, channelUsedUnits: 80 });

    // 2. EDITOR can inspect quota status
    const statusRes = await request(testApp)
      .get('/api/v1/youtube/quota')
      .set('Authorization', `Bearer ${editorToken}`)
      .set('x-workspace-id', workspaceId);
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.data.quota.dailyQuotaLimit).toBe(10000);
    expect(statusRes.body.data.quota.channels).toHaveLength(1);

    // 3. EDITOR cannot modify workspace quota budget (403)
    const editorPatch = await request(testApp)
      .patch('/api/v1/youtube/quota/budget')
      .set('Authorization', `Bearer ${editorToken}`)
      .set('x-workspace-id', workspaceId)
      .send({ dailyQuotaLimit: 20000, reservedUploadQuota: 10000, circuitBreakerPercent: 90 });
    expect(editorPatch.status).toBe(403);

    // 4. Rejects reservedUploadQuota > dailyQuotaLimit (400)
    const invalidBudget = await request(testApp)
      .patch('/api/v1/youtube/quota/budget')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        dailyQuotaLimit: 5000,
        reservedUploadQuota: 8000,
        circuitBreakerPercent: 85,
      } satisfies WorkspaceQuotaConfig);
    expect(invalidBudget.status).toBe(400);

    // 5. ADMIN updates budget cleanly and persists
    const validPatch = await request(testApp)
      .patch('/api/v1/youtube/quota/budget')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        dailyQuotaLimit: 50000,
        reservedUploadQuota: 15000,
        circuitBreakerPercent: 90,
      } satisfies WorkspaceQuotaConfig);
    expect(validPatch.status).toBe(200);
    expect(validPatch.body.data.quota.dailyQuotaLimit).toBe(50000);
    expect(validPatch.body.data.quota.generalAvailableLimit).toBe(35000);
  });
});
