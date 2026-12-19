import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import mongoose, { Schema, type Document } from 'mongoose';
import {
  ABTestStatus,
  ABTestType,
  AuditAction,
  AuditTarget,
  CommentCategory,
  ModerationStatus,
  PrivacyStatus,
  QueueName,
  SubscriptionTier,
  UserRole,
  UserStatus,
  VideoPipelineStatus,
} from '@yt-studio/shared';
import { database, DatabaseState } from '../database/connection.js';
import { softDeletePlugin, type SoftDeleteDocument } from '../database/plugins/soft-delete.plugin.js';
import { toJSONPlugin } from '../database/plugins/toJSON.plugin.js';
import { ABTestRepository } from '../repositories/ab-test.repository.js';
import { ApiKeyRepository } from '../repositories/api-key.repository.js';
import { AuditLogRepository } from '../repositories/audit-log.repository.js';
import { ChannelRepository } from '../repositories/channel.repository.js';
import { CommentRepository } from '../repositories/comment.repository.js';
import { NotificationRepository } from '../repositories/notification.repository.js';
import { ScheduledTaskRepository } from '../repositories/schedule.repository.js';
import { UserRepository } from '../repositories/user.repository.js';
import { VideoRepository } from '../repositories/video.repository.js';
import { WorkspaceRepository } from '../repositories/workspace.repository.js';
import { startTestMongo, type TestMongoHandle } from '../test/mongo-harness.js';

interface IPluginEntity extends Document, SoftDeleteDocument {
  title: string;
  password?: string;
}

const PluginEntitySchema = new Schema<IPluginEntity>(
  {
    title: { type: String, required: true },
    password: { type: String },
  },
  { timestamps: true },
);
PluginEntitySchema.plugin(toJSONPlugin);
PluginEntitySchema.plugin(softDeletePlugin);

const PluginEntityModel: mongoose.Model<IPluginEntity> =
  (mongoose.models['IntegrationPluginEntity'] as mongoose.Model<IPluginEntity> | undefined) ??
  mongoose.model<IPluginEntity>('IntegrationPluginEntity', PluginEntitySchema);

describe('Phase 100: MongoDB DatabaseConnection, Plugins & Repositories Integration', () => {
  let mongo: TestMongoHandle;

  const userRepo = new UserRepository();
  const workspaceRepo = new WorkspaceRepository();
  const apiKeyRepo = new ApiKeyRepository();
  const channelRepo = new ChannelRepository();
  const videoRepo = new VideoRepository();
  const auditRepo = new AuditLogRepository();
  const scheduleRepo = new ScheduledTaskRepository();
  const commentRepo = new CommentRepository();
  const abTestRepo = new ABTestRepository();
  const notificationRepo = new NotificationRepository();

  beforeAll(async () => {
    mongo = await startTestMongo();
  }, 60_000);

  afterAll(async () => {
    await mongo?.stop();
  });

  beforeEach(async () => {
    await mongo.clearCollections();
  });

  it('connects DatabaseConnection singleton cleanly, reports CONNECTED + ping() true, and enforces softDelete + toJSON persistence', async () => {
    expect(database.isConnected()).toBe(true);
    expect(database.getState()).toBe(DatabaseState.CONNECTED);
    await expect(database.ping()).resolves.toBe(true);

    const created = await new PluginEntityModel({
      title: 'Live DB Doc',
      password: 'hidden-secret',
    }).save();
    expect(created.toJSON()).not.toHaveProperty('password');
    expect(created.toJSON()).not.toHaveProperty('_id');
    expect(created.toJSON()).not.toHaveProperty('__v');

    await created.softDelete();
    const afterDelete = await PluginEntityModel.find({}).exec();
    expect(afterDelete).toHaveLength(0);

    const deletedDocs = await (
      PluginEntityModel as unknown as { findDeleted(): Promise<IPluginEntity[]> }
    ).findDeleted();
    expect(deletedDocs).toHaveLength(1);

    await (
      PluginEntityModel as unknown as { restoreById(id: string): Promise<IPluginEntity | null> }
    ).restoreById(String(created._id));
    const afterRestore = await PluginEntityModel.find({}).exec();
    expect(afterRestore).toHaveLength(1);
  });

  it('persists Users, Workspaces, Channels, Videos, ApiKeys, Schedules, and AuditLogs against real MongoDB', async () => {
    // 1. UserRepository + unique index check
    const user = await userRepo.createUser({
      email: 'Creator@Example.com',
      name: 'Creator One',
      passwordHash: 'salt:hash123',
      role: UserRole.OWNER,
      status: UserStatus.PENDING_VERIFICATION,
      emailVerified: false,
      profile: { timezone: 'UTC' },
    });
    expect(user.email).toBe('creator@example.com');
    await expect(
      userRepo.createUser({
        email: 'creator@example.com',
        name: 'Duplicate',
        passwordHash: 'salt:hash999',
        role: UserRole.EDITOR,
        status: UserStatus.ACTIVE,
        emailVerified: true,
        profile: { timezone: 'UTC' },
      }),
    ).rejects.toThrow();

    const verifiedUser = await userRepo.markEmailVerified(String(user._id));
    expect(verifiedUser?.emailVerified).toBe(true);
    expect(verifiedUser?.status).toBe(UserStatus.ACTIVE);
    const withHash = await userRepo.findByEmail('creator@example.com', true);
    expect(withHash?.passwordHash).toBe('salt:hash123');

    // 2. WorkspaceRepository
    const ws = await workspaceRepo.createWorkspace({
      name: 'Studio Ops',
      slug: 'studio-ops',
      tier: SubscriptionTier.PRO,
      ownerId: String(user._id),
      members: [
        {
          userId: String(user._id),
          role: UserRole.OWNER,
          joinedAt: new Date(),
        },
      ],
      quotaConfig: {
        dailyQuotaLimit: 10_000,
        reservedUploadQuota: 1_500,
        circuitBreakerPercent: 85,
      },
    });
    const wsId = String(ws._id);
    expect(await workspaceRepo.existsBySlug('studio-ops')).toBe(true);
    expect(await workspaceRepo.findAllForUser(String(user._id))).toHaveLength(1);

    await workspaceRepo.addMember(wsId, {
      userId: 'user-2',
      role: UserRole.VIEWER,
      joinedAt: new Date(),
    });
    const updatedRole = await workspaceRepo.updateMemberRole(wsId, 'user-2', UserRole.EDITOR);
    expect(updatedRole?.members.find((m) => m.userId === 'user-2')?.role).toBe(UserRole.EDITOR);
    const afterRemove = await workspaceRepo.removeMember(wsId, 'user-2');
    expect(afterRemove?.members).toHaveLength(1);

    // 3. ChannelRepository (upsert + credential projection protection + default switch)
    const ch1 = await channelRepo.upsertConnectedChannel({
      workspaceId: wsId,
      youtubeChannelId: 'UCintegrationChan0000001',
      metadata: {
        title: 'Integration Main',
        description: 'Live DB channel',
        subscriberCount: 5000,
        videoCount: 40,
        viewCount: 250000,
        defaultLanguage: 'en',
      },
      quotaBudget: {
        allocatedDailyUnits: 5000,
        usedTodayUnits: 0,
        lastResetDatePst: '2026-12-16',
      },
      credentials: {
        accessTokenEncrypted: {
          iv: 'iv-acc',
          ciphertext: 'enc-access',
          tag: 'tag-acc',
          encryptedAt: new Date(),
        },
        refreshTokenEncrypted: {
          iv: 'iv-ref',
          ciphertext: 'enc-refresh',
          tag: 'tag-ref',
          encryptedAt: new Date(),
        },
        tokenExpiresAt: new Date(Date.now() + 3_600_000),
        scopes: ['https://www.googleapis.com/auth/youtube'],
      },
      isDefault: true,
    });
    const chId = String(ch1._id);
    expect(ch1.toJSON()).not.toHaveProperty('credentials');
    const chWithCreds = await channelRepo.findByIdInWorkspaceWithCredentials(wsId, chId);
    expect(chWithCreds?.credentials?.refreshTokenEncrypted.ciphertext).toBe('enc-refresh');

    // 4. VideoRepository (draft, upsert synced, filtered query & due schedules)
    const draft = await videoRepo.createDraftVideo({
      workspaceId: wsId,
      channelId: chId,
      status: VideoPipelineStatus.SCRIPTING,
      metadata: {
        title: 'MongoDB Integration Deep Dive',
        description: 'End-to-end DB tests',
        tags: ['mongodb', 'vitest'],
        categoryId: '28',
        privacyStatus: PrivacyStatus.PRIVATE,
        playlistIds: [],
      },
    });
    await videoRepo.updateUploadSessionState(wsId, String(draft._id), {
      status: VideoPipelineStatus.SCHEDULED,
      metadata: {
        title: 'MongoDB Integration Deep Dive',
        description: 'End-to-end DB tests',
        tags: ['mongodb', 'vitest'],
        categoryId: '28',
        privacyStatus: PrivacyStatus.PRIVATE,
        playlistIds: [],
        scheduledPublishTime: new Date('2026-12-01T10:00:00.000Z'),
      },
    });

    const page = await videoRepo.listByWorkspace(wsId, {
      channelId: chId,
      status: VideoPipelineStatus.SCHEDULED,
      search: 'Deep Dive',
    });
    expect(page.total).toBe(1);
    const dueVideos = await videoRepo.findDueScheduledVideos(
      wsId,
      new Date('2026-12-16T00:00:00.000Z'),
      chId,
    );
    expect(dueVideos).toHaveLength(1);

    // 5. ApiKeyRepository + AuditLogRepository + ScheduledTaskRepository
    const key = await apiKeyRepo.createKey({
      workspaceId: wsId,
      name: 'CI Automation Key',
      keyPrefix: 'ytk_live_ci01',
      keyHash: 'hash-ci01',
      scopes: ['videos:read', 'videos:write'],
      createdByUserId: String(user._id),
    });
    const foundKey = await apiKeyRepo.findActiveByHash('hash-ci01');
    expect(foundKey?.name).toBe('CI Automation Key');
    await apiKeyRepo.revokeInWorkspace(wsId, String(key._id));
    expect(await apiKeyRepo.findActiveByHash('hash-ci01')).toBeNull();

    await auditRepo.createEntry({
      workspaceId: wsId,
      userId: String(user._id),
      action: AuditAction.UPDATE,
      targetType: AuditTarget.VIDEO,
      targetId: String(draft._id),
    });
    const audits = await auditRepo.findManyByWorkspace(wsId, {
      action: AuditAction.UPDATE,
    });
    expect(audits.total).toBe(1);

    const task = await scheduleRepo.createTask({
      workspaceId: wsId,
      channelId: chId,
      name: 'Hourly Sync',
      queueName: QueueName.CHANNEL_SYNC,
      jobName: 'sync',
      cronExpression: '0 * * * *',
      timezone: 'UTC',
      payload: { full: false },
      enabled: true,
      nextRunAt: new Date('2026-12-01T00:00:00.000Z'),
    });
    expect(await scheduleRepo.findDueTasks(new Date('2026-12-16T00:00:00.000Z'), wsId)).toHaveLength(1);
    const executedTask = await scheduleRepo.recordExecution(String(task._id), {
      executedAt: new Date(),
      nextRunAt: new Date('2026-12-17T00:00:00.000Z'),
      lastJobId: 'job-sync-1',
    });
    expect(executedTask?.runCount).toBe(1);
    await expect(scheduleRepo.countEnabledSummaryInWorkspace(wsId)).resolves.toEqual({
      enabled: 1,
      disabled: 0,
      total: 1,
    });
  });

  it('persists Comments, ABTests, and Notifications with real MongoDB queries and soft deletes', async () => {
    const wsId = 'ws-int-domain-1';
    const chId = 'ch-int-domain-1';

    const comment = await commentRepo.upsertComment({
      workspaceId: wsId,
      channelId: chId,
      videoId: 'vid-1',
      youtubeCommentId: 'ytc-100',
      text: 'Great breakdown on MongoDB indexes!',
      author: {
        channelId: 'UCviewerChannel01',
        displayName: 'Viewer One',
        isChannelOwner: false,
      },
      likeCount: 4,
      category: CommentCategory.PRAISE,
      sentimentScore: 0.9,
      moderationStatus: ModerationStatus.PENDING_APPROVAL,
      publishedAt: new Date(),
    });
    const commentId = String(comment._id);
    const moderated = await commentRepo.updateModeration(wsId, commentId, {
      moderationStatus: ModerationStatus.APPROVED,
      moderationNote: 'Verified constructive feedback',
    });
    expect(moderated?.moderationStatus).toBe(ModerationStatus.APPROVED);
    const commentPage = await commentRepo.listByWorkspace(wsId, {
      moderationStatus: ModerationStatus.APPROVED,
    });
    expect(commentPage.total).toBe(1);

    const abTest = await abTestRepo.createTest({
      workspaceId: wsId,
      channelId: chId,
      videoId: 'vid-1',
      testType: ABTestType.TITLE,
      status: ABTestStatus.RUNNING,
      variants: [
        {
          id: 'vA',
          label: 'A',
          title: 'Variant A',
          isActive: true,
          impressions: 100,
          clicks: 8,
          ctrPercent: 8,
          watchTimeMinutes: 200,
        },
        {
          id: 'vB',
          label: 'B',
          title: 'Variant B',
          isActive: false,
          impressions: 100,
          clicks: 14,
          ctrPercent: 14,
          watchTimeMinutes: 310,
        },
      ],
      rotationIntervalHours: 24,
      confidenceThresholdPercent: 95,
      currentVariantIndex: 0,
    });
    const abList = await abTestRepo.listByWorkspace(wsId, { status: ABTestStatus.RUNNING });
    expect(abList.total).toBe(1);
    expect(await abTestRepo.findByIdInWorkspace(wsId, String(abTest._id))).not.toBeNull();

    const n1 = await notificationRepo.createNotification({
      workspaceId: wsId,
      category: 'QUOTA_ALERT',
      severity: 'WARNING',
      title: 'Quota 85%',
      message: 'Circuit breaker warning',
      isRead: false,
      emailDispatched: false,
    });
    await notificationRepo.createNotification({
      workspaceId: wsId,
      category: 'SYSTEM',
      severity: 'INFO',
      title: 'Sync Complete',
      message: 'Synced 12 videos',
      isRead: false,
      emailDispatched: false,
    });
    await notificationRepo.markAsRead(wsId, String(n1._id));
    expect(await notificationRepo.markAllAsRead(wsId)).toBe(1);
    await notificationRepo.softDeleteInWorkspace(wsId, String(n1._id));
    const notifPage = await notificationRepo.listByWorkspace(wsId, {});
    expect(notifPage.total).toBe(1);
  });
});
