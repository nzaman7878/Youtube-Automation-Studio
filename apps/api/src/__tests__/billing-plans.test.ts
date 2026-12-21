import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import {
  SubscriptionTier,
  UserRole,
  UserStatus,
  evaluateUsageLimit,
  getPlanEntitlements,
} from '@yt-studio/shared';
import { createApp } from '../app.js';
import { QuotaExceededError } from '../errors/app-error.js';
import { ChannelModel } from '../models/channel.model.js';
import { UserModel } from '../models/user.model.js';
import { WorkspaceModel } from '../models/workspace.model.js';
import { billingService } from '../services/billing.service.js';
import { startTestMongo, type TestMongoHandle } from '../test/mongo-harness.js';
import { signAccessToken } from '../utils/jwt.js';

describe('Phase 108: Billing Plans, Entitlements & Usage Limits', () => {
  let mongo: TestMongoHandle;

  beforeAll(async () => {
    mongo = await startTestMongo();
  }, 60_000);

  afterAll(async () => {
    await mongo?.stop();
  });

  beforeEach(async () => {
    await mongo.clearCollections();
  });

  it('returns 4-tier plan catalog via GET /api/v1/billing/plans and evaluates usage limits', async () => {
    const app = createApp();
    const res = await request(app).get('/api/v1/billing/plans');
    expect(res.status).toBe(200);
    expect(res.body.data.plans).toHaveLength(4);
    expect(res.body.data.plans.map((p: { tier: string }) => p.tier)).toEqual([
      SubscriptionTier.STARTER,
      SubscriptionTier.PRO,
      SubscriptionTier.AGENCY,
      SubscriptionTier.ENTERPRISE,
    ]);

    expect(getPlanEntitlements(SubscriptionTier.PRO).maxChannels).toBe(5);
    expect(evaluateUsageLimit(1, 1)).toEqual({
      used: 1,
      limit: 1,
      unlimited: false,
      percentUsed: 100,
      exceeded: true,
    });
    expect(evaluateUsageLimit(50, Number.MAX_SAFE_INTEGER).unlimited).toBe(true);
  });

  it('computes workspace usage, enforces plan ceilings, and upgrades tier with RBAC guardrails', async () => {
    const app = createApp();
    const owner = await UserModel.create({
      email: 'billing-owner@example.com',
      name: 'Billing Owner',
      passwordHash: 'hashed-password',
      role: UserRole.OWNER,
      status: UserStatus.ACTIVE,
    });
    const viewer = await UserModel.create({
      email: 'billing-viewer@example.com',
      name: 'Billing Viewer',
      passwordHash: 'hashed-password',
      role: UserRole.VIEWER,
      status: UserStatus.ACTIVE,
    });

    const workspace = await WorkspaceModel.create({
      name: 'Creator Studio',
      slug: 'creator-studio-billing',
      tier: SubscriptionTier.STARTER,
      ownerId: owner.id,
      members: [
        { userId: owner.id, role: UserRole.OWNER, joinedAt: new Date() },
        { userId: viewer.id, role: UserRole.VIEWER, joinedAt: new Date() },
      ],
    });

    await ChannelModel.create({
      workspaceId: workspace.id,
      youtubeChannelId: 'UC0000000000000000000001',
      metadata: { title: 'Primary Channel' },
      quotaBudget: {
        allocatedDailyUnits: 10000,
        usedTodayUnits: 0,
        lastResetDatePst: '2026-12-21',
      },
      syncStatus: 'IDLE',
      credentials: {
        accessTokenEncrypted: { iv: '0'.repeat(24), ciphertext: 'abcd', tag: '0'.repeat(32) },
        refreshTokenEncrypted: { iv: '0'.repeat(24), ciphertext: 'efgh', tag: '0'.repeat(32) },
        tokenExpiresAt: new Date(Date.now() + 3600_000),
        scopes: ['https://www.googleapis.com/auth/youtube'],
      },
    });

    const ownerToken = signAccessToken({
      sub: owner.id,
      email: owner.email,
      role: UserRole.OWNER,
    });
    const viewerToken = signAccessToken({
      sub: viewer.id,
      email: viewer.email,
      role: UserRole.VIEWER,
    });

    // Usage endpoint reports 1/1 channel used (exceeded on STARTER)
    const usageRes = await request(app)
      .get('/api/v1/billing/usage')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspace.id);
    expect(usageRes.status).toBe(200);
    expect(usageRes.body.data.tier).toBe(SubscriptionTier.STARTER);
    expect(usageRes.body.data.usage.channels.exceeded).toBe(true);
    expect(usageRes.body.data.usage.members.used).toBe(2);

    // Enforcement blocks adding another channel on STARTER
    await expect(
      billingService.assertUsageWithinLimit(workspace.id, 'channels'),
    ).rejects.toThrowError(QuotaExceededError);

    // Viewer cannot upgrade workspace plan (RBAC 403)
    const forbiddenRes = await request(app)
      .post('/api/v1/billing/plan')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspace.id)
      .send({ tier: SubscriptionTier.PRO });
    expect(forbiddenRes.status).toBe(403);

    // Owner upgrades workspace to PRO -> channel limit lifts to 5 & daily quota updates to 25,000
    const upgradeRes = await request(app)
      .post('/api/v1/billing/plan')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspace.id)
      .send({ tier: SubscriptionTier.PRO });
    expect(upgradeRes.status).toBe(200);
    expect(upgradeRes.body.data.tier).toBe(SubscriptionTier.PRO);
    expect(upgradeRes.body.data.entitlements.dailyYoutubeQuotaUnits).toBe(25000);
    expect(upgradeRes.body.data.usage.channels.exceeded).toBe(false);

    const allowed = await billingService.assertUsageWithinLimit(workspace.id, 'channels');
    expect(allowed.exceeded).toBe(false);
    expect(allowed.limit).toBe(5);
  });
});
