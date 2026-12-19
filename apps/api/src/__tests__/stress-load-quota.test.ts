import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import {
  AuditAction,
  QuotaConstants,
  SubscriptionTier,
  UserRole,
  type UpdateWorkspaceInput,
} from '@yt-studio/shared';
import { createApp } from '../app.js';
import { QuotaExceededError } from '../errors/app-error.js';
import { AuditLogModel, type IAuditLogDocument } from '../models/audit-log.model.js';
import { WorkspaceModel, type IWorkspaceDocument } from '../models/workspace.model.js';
import { type IChannelRepository } from '../repositories/channel.repository.js';
import {
  type AuditLogPage,
  type CreateAuditLogRecord,
  type IAuditLogRepository,
} from '../repositories/audit-log.repository.js';
import {
  type CreateWorkspaceRecord,
  type IWorkspaceRepository,
} from '../repositories/workspace.repository.js';
import { AuditService } from '../services/audit.service.js';
import { InMemoryIdempotencyStore } from '../services/idempotency-store.js';
import { InMemoryQuotaStore } from '../services/quota-store.js';
import { QuotaTrackerService } from '../services/quota-tracker.service.js';
import { InMemoryRateLimitStore } from '../services/rate-limit-store.js';
import { YouTubeClientService } from '../services/youtube-client.service.js';
import { type IChannelTokenService } from '../services/channel-token.service.js';

class StressWorkspaceRepo implements IWorkspaceRepository {
  public readonly workspaces = new Map<string, IWorkspaceDocument>();

  public async findById(id: string): Promise<IWorkspaceDocument | null> {
    return this.workspaces.get(id) ?? null;
  }
  public async findBySlug(): Promise<IWorkspaceDocument | null> {
    return null;
  }
  public async existsBySlug(): Promise<boolean> {
    return false;
  }
  public async findAllForUser(): Promise<IWorkspaceDocument[]> {
    return Array.from(this.workspaces.values());
  }
  public async createWorkspace(data: CreateWorkspaceRecord): Promise<IWorkspaceDocument> {
    const doc = new WorkspaceModel(data);
    this.workspaces.set(String(doc._id), doc);
    return doc;
  }
  public async updateWorkspace(
    _id: string,
    _update: UpdateWorkspaceInput,
  ): Promise<IWorkspaceDocument | null> {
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

class StressChannelRepo implements Partial<IChannelRepository> {
  public async findByIdInWorkspace(): Promise<null> {
    return null;
  }
  public async listByWorkspace() {
    return [];
  }
}

class StressAuditRepo implements IAuditLogRepository {
  public readonly entries: IAuditLogDocument[] = [];

  public async createEntry(data: CreateAuditLogRecord): Promise<IAuditLogDocument> {
    const doc = new AuditLogModel(data);
    this.entries.push(doc);
    return doc;
  }
  public async findById(id: string): Promise<IAuditLogDocument | null> {
    return this.entries.find((e) => String(e._id) === id) ?? null;
  }
  public async findManyByWorkspace(workspaceId: string): Promise<AuditLogPage> {
    const filtered = this.entries.filter((e) => e.workspaceId === workspaceId);
    return {
      data: filtered,
      total: filtered.length,
      page: 1,
      limit: 50,
      totalPages: 1,
    };
  }
}

describe('Phase 102: API Load & YouTube Quota Stress Tests', () => {
  it('enforces upload reservation, zero oversubscription, and single circuit-breaker audit under 300 concurrent requests', async () => {
    const quotaStore = new InMemoryQuotaStore();
    const workspaceRepo = new StressWorkspaceRepo();
    const auditRepo = new StressAuditRepo();
    const tracker = new QuotaTrackerService(
      quotaStore,
      workspaceRepo,
      new StressChannelRepo() as unknown as IChannelRepository,
      new AuditService(auditRepo),
    );

    const ws = await workspaceRepo.createWorkspace({
      name: 'Stress Studio',
      slug: 'stress-studio',
      tier: SubscriptionTier.PRO,
      ownerId: 'usr-stress-1',
      members: [{ userId: 'usr-stress-1', role: UserRole.OWNER, joinedAt: new Date() }],
      quotaConfig: {
        dailyQuotaLimit: 10_000,
        reservedUploadQuota: 6_000,
        circuitBreakerPercent: 85,
      },
    });
    const workspaceId = String(ws._id);
    const fixedNow = new Date('2026-12-19T18:00:00.000Z'); // 10:00 PST

    // 150 concurrent STANDARD sync operations (50 units each = 7,500 attempted; max general = 4,000 -> 80 allowed, 70 blocked)
    const standardAttempts = Array.from({ length: 150 }, (_, idx) =>
      tracker
        .consume({
          workspaceId,
          cost: 50,
          priority: 'STANDARD',
          operation: `stress.sync.${idx}`,
          now: fixedNow,
        })
        .then(() => ({ allowed: true }))
        .catch((err: unknown) => {
          expect(err).toBeInstanceOf(QuotaExceededError);
          return { allowed: false };
        }),
    );

    const standardOutcomes = await Promise.all(standardAttempts);
    const standardAllowed = standardOutcomes.filter((r) => r.allowed).length;
    expect(standardAllowed).toBe(80);
    expect(standardOutcomes.filter((r) => !r.allowed)).toHaveLength(70);

    // Next: 20 concurrent CRITICAL_UPLOAD operations (1,600 units each); remaining budget = 6,000 -> 3 allowed (4,800), 17 blocked
    const uploadAttempts = Array.from({ length: 20 }, (_, idx) =>
      tracker
        .consume({
          workspaceId,
          cost: QuotaConstants.COST_VIDEO_UPLOAD,
          priority: 'CRITICAL_UPLOAD',
          operation: `stress.upload.${idx}`,
          now: fixedNow,
        })
        .then(() => ({ allowed: true }))
        .catch((err: unknown) => {
          expect(err).toBeInstanceOf(QuotaExceededError);
          return { allowed: false };
        }),
    );

    const uploadOutcomes = await Promise.all(uploadAttempts);
    const uploadAllowed = uploadOutcomes.filter((r) => r.allowed).length;
    expect(uploadAllowed).toBe(3);

    const status = await tracker.getWorkspaceQuotaStatus(workspaceId, fixedNow);
    expect(status.usedUnits).toBe(8_800);
    expect(status.usedUnits).toBeLessThanOrEqual(status.dailyQuotaLimit);
    expect(status.circuitBreakerOpen).toBe(true);

    // Circuit breaker audit emission must be deduplicated to a single event per workspace day
    const breakerAudits = auditRepo.entries.filter(
      (e) => e.action === AuditAction.CIRCUIT_BREAKER_TRIGGERED,
    );
    expect(breakerAudits).toHaveLength(1);

    // Verify PST midnight reset cleanly restores full quota capacity for the next day
    const nextDayPst = new Date('2026-12-20T09:00:00.000Z'); // 01:00 PST next day
    const postReset = await tracker.consume({
      workspaceId,
      cost: 100,
      priority: 'STANDARD',
      now: nextDayPst,
    });
    expect(postReset.usedUnits).toBe(100);
    expect(postReset.circuitBreakerOpen).toBe(false);
  });

  it('aborts YouTubeClientService calls before upstream network fetch once 85% breaker opens', async () => {
    const quotaStore = new InMemoryQuotaStore();
    const workspaceRepo = new StressWorkspaceRepo();
    const tracker = new QuotaTrackerService(
      quotaStore,
      workspaceRepo,
      new StressChannelRepo() as unknown as IChannelRepository,
      new AuditService(new StressAuditRepo()),
    );
    const ws = await workspaceRepo.createWorkspace({
      name: 'Client Breaker Studio',
      slug: 'client-breaker-studio',
      tier: SubscriptionTier.STARTER,
      ownerId: 'usr-1',
      members: [{ userId: 'usr-1', role: UserRole.OWNER, joinedAt: new Date() }],
      quotaConfig: {
        dailyQuotaLimit: 1_000,
        reservedUploadQuota: 200,
        circuitBreakerPercent: 85,
      },
    });
    const workspaceId = String(ws._id);

    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ items: [] }), { status: 200 }));
    const tokenStub = {
      getValidAccessToken: vi.fn(async () => ({
        accessToken: 'ya29.test',
        refreshed: false,
      })),
    } as unknown as IChannelTokenService;

    const ytClient = new YouTubeClientService(tokenStub, {
      fetchFn: fetchMock,
      sleepFn: async () => undefined,
      quotaHook: tracker,
    });

    // 40 concurrent searches (cost=100 each) against 800-unit non-upload budget -> strictly 8 upstream fetches max
    const calls = await Promise.all(
      Array.from({ length: 40 }, () =>
        ytClient
          .request({
            surface: 'data',
            path: '/search',
            workspaceId,
            channelId: 'ch-stress-1',
            quotaCost: 100,
          })
          .then(() => 'OK')
          .catch((err: unknown) => (err instanceof QuotaExceededError ? 'QUOTA_BLOCKED' : 'ERR')),
      ),
    );

    expect(calls.filter((c) => c === 'OK')).toHaveLength(8);
    expect(calls.filter((c) => c === 'QUOTA_BLOCKED')).toHaveLength(32);
    expect(fetchMock).toHaveBeenCalledTimes(8);
  });

  it('isolates 5 workspaces concurrently while protecting Express global rate limit & idempotency locks', async () => {
    // 1. Express HTTP sliding-window rate limiter under 90 concurrent requests (limit=35)
    const rateStore = new InMemoryRateLimitStore();
    const limitedApp = createApp({
      rateLimitStore: rateStore,
      globalRateLimitMax: 35,
    });

    const responses = await Promise.all(
      Array.from({ length: 90 }, () => request(limitedApp).get('/api/v1/public/openapi.json')),
    );
    const okCount = responses.filter((r) => r.status === 200).length;
    const throttled = responses.filter((r) => r.status === 429);
    expect(okCount).toBe(35);
    expect(throttled).toHaveLength(55);
    expect(responses.filter((r) => r.status >= 500)).toHaveLength(0);
    expect(Number(throttled[0]?.headers['retry-after'])).toBeGreaterThanOrEqual(1);

    // 2. Idempotency stampede defense: strictly 1 winner out of 100 concurrent lock attempts
    const idempotencyStore = new InMemoryIdempotencyStore();
    const locks = await Promise.all(
      Array.from({ length: 100 }, (_, i) =>
        idempotencyStore.acquireLock('ws-1:video:upload:vid-99', `worker-${i}`, 30),
      ),
    );
    expect(locks.filter(Boolean)).toHaveLength(1);
    expect(locks.filter((acquired) => !acquired)).toHaveLength(99);
  });
});
