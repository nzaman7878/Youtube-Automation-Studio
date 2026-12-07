import { beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import {
  AgentType,
  AuditAction,
  AuditTarget,
  PrivacyStatus,
  QueueName,
  SubscriptionTier,
  UserRole,
  VideoPipelineStatus,
  type ListAgentRunsQueryInput,
  type ListDlqQueryInput,
  type ListN8nExecutionsQueryInput,
  type ListN8nWorkflowsQueryInput,
} from '@yt-studio/shared';
import { AgentRunModel, type IAgentRunDocument } from '../models/agent-run.model.js';
import { AuditLogModel, type IAuditLogDocument } from '../models/audit-log.model.js';
import {
  ChannelModel,
  type IChannelCredentials,
  type IChannelDocument,
} from '../models/channel.model.js';
import { DeadLetterModel, type IDeadLetterDocument } from '../models/dead-letter.model.js';
import {
  N8nExecutionLogModel,
  type IN8nExecutionLogDocument,
} from '../models/n8n-execution-log.model.js';
import {
  N8nWorkflowModel,
  type IN8nWorkflowDocument,
} from '../models/n8n-workflow.model.js';
import { VideoModel, type IVideoDocument } from '../models/video.model.js';
import { WorkspaceModel, type IWorkspaceDocument } from '../models/workspace.model.js';
import {
  type CreateAgentRunRecord,
  type IAgentRunRepository,
} from '../repositories/agent-run.repository.js';
import {
  type AuditLogPage,
  type CreateAuditLogRecord,
  type IAuditLogRepository,
} from '../repositories/audit-log.repository.js';
import { type PaginatedResult } from '../repositories/base.repository.js';
import {
  type ChannelSettingsPatch,
  type ChannelSyncStatePatch,
  type IChannelRepository,
  type UpsertConnectedChannelRecord,
} from '../repositories/channel.repository.js';
import {
  type CreateDeadLetterRecord,
  type DeadLetterStatusSummary,
  type IDeadLetterRepository,
} from '../repositories/dead-letter.repository.js';
import {
  type ExecutionSummaryMetrics,
  type IN8nExecutionLogRepository,
  type UpsertN8nExecutionLogRecord,
} from '../repositories/n8n-execution-log.repository.js';
import {
  type CreateN8nWorkflowRecord,
  type IN8nWorkflowRepository,
  type UpdateN8nWorkflowPatch,
} from '../repositories/n8n-workflow.repository.js';
import {
  type CreateDraftVideoRecord,
  type IVideoRepository,
  type ListVideosFilter,
  type UpdateUploadSessionPatch,
  type UpsertSyncedVideoRecord,
} from '../repositories/video.repository.js';
import {
  type CreateWorkspaceRecord,
  type IWorkspaceRepository,
} from '../repositories/workspace.repository.js';
import { AuditController } from '../controllers/audit.controller.js';
import { DashboardController } from '../controllers/dashboard.controller.js';
import { WorkspaceController } from '../controllers/workspace.controller.js';
import { errorMiddleware } from '../middlewares/error.middleware.js';
import { requestIdMiddleware } from '../middlewares/request-id.middleware.js';
import { createRequireWorkspaceMember } from '../middlewares/workspace.middleware.js';
import { createWorkspaceRouter } from '../routes/workspace.routes.js';
import { AuditService } from '../services/audit.service.js';
import { DashboardService } from '../services/dashboard.service.js';
import { signAccessToken } from '../utils/jwt.js';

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
    const doc = new WorkspaceModel({ ...data, isDeleted: false });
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

class InMemoryChannelRepository implements IChannelRepository {
  public channels: IChannelDocument[] = [];
  public async findById() {
    return null;
  }
  public async findByIdInWorkspace() {
    return null;
  }
  public async findByIdInWorkspaceWithCredentials() {
    return null;
  }
  public async findByIdWithCredentials() {
    return null;
  }
  public async findByWorkspaceAndYoutubeId() {
    return null;
  }
  public async listByWorkspace(workspaceId: string) {
    return this.channels.filter((c) => c.workspaceId === workspaceId && !c.isDeleted);
  }
  public async upsertConnectedChannel(data: UpsertConnectedChannelRecord) {
    const doc = new ChannelModel({
      ...data,
      syncStatus: data.syncStatus ?? 'IDLE',
      isDefault: Boolean(data.isDefault),
      isActive: true,
      isDeleted: false,
    });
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
  public async updateChannelCredentials(
    _w: string,
    _c: string,
    _cr: IChannelCredentials,
  ) {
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
  public async findByIdInWorkspace() {
    return null;
  }
  public async findByYouTubeIdInWorkspace() {
    return null;
  }
  public async listByWorkspace(
    workspaceId: string,
    filter: ListVideosFilter = {},
  ): Promise<PaginatedResult<IVideoDocument>> {
    const filtered = this.videos.filter((v) => {
      if (v.workspaceId !== workspaceId || v.isDeleted) return false;
      if (filter.channelId && v.channelId !== filter.channelId) return false;
      if (filter.status && v.status !== filter.status) return false;
      return true;
    });
    return {
      data: filtered,
      total: filtered.length,
      page: 1,
      limit: filter.limit ?? 100,
      totalPages: 1,
    };
  }
  public async listScheduledByWorkspace(
    workspaceId: string,
    filter: { channelId?: string; page?: number; limit?: number } = {},
  ): Promise<PaginatedResult<IVideoDocument>> {
    const filtered = this.videos.filter(
      (v) =>
        v.workspaceId === workspaceId &&
        v.status === VideoPipelineStatus.SCHEDULED &&
        (!filter.channelId || v.channelId === filter.channelId) &&
        !v.isDeleted,
    );
    return {
      data: filtered.slice(0, filter.limit ?? 5),
      total: filtered.length,
      page: 1,
      limit: filter.limit ?? 5,
      totalPages: 1,
    };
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

class InMemoryAgentRunRepository implements IAgentRunRepository {
  public runs: IAgentRunDocument[] = [];
  public async createRun(data: CreateAgentRunRecord) {
    const doc = new AgentRunModel({ ...data, isDeleted: false, createdAt: new Date() });
    this.runs.push(doc);
    return doc;
  }
  public async findByIdInWorkspace() {
    return null;
  }
  public async listByWorkspace(
    workspaceId: string,
    query: Partial<ListAgentRunsQueryInput> = {},
  ): Promise<PaginatedResult<IAgentRunDocument>> {
    const filtered = this.runs.filter(
      (r) =>
        r.workspaceId === workspaceId &&
        (!query.channelId || r.channelId === query.channelId) &&
        !r.isDeleted,
    );
    return {
      data: filtered,
      total: filtered.length,
      page: 1,
      limit: query.limit ?? 100,
      totalPages: 1,
    };
  }
}

class InMemoryWorkflowRepo implements IN8nWorkflowRepository {
  public workflows: IN8nWorkflowDocument[] = [];
  public async createWorkflow(data: CreateN8nWorkflowRecord) {
    const doc = new N8nWorkflowModel({ ...data, isDeleted: false });
    this.workflows.push(doc);
    return doc;
  }
  public async findByIdInWorkspace() {
    return null;
  }
  public async findByN8nIdInWorkspace() {
    return null;
  }
  public async countInWorkspace() {
    return this.workflows.length;
  }
  public async listByWorkspace(
    workspaceId: string,
    query: Partial<ListN8nWorkflowsQueryInput> = {},
  ): Promise<PaginatedResult<IN8nWorkflowDocument>> {
    const filtered = this.workflows.filter(
      (w) =>
        w.workspaceId === workspaceId &&
        (query.active === undefined || w.active === query.active) &&
        (!query.channelId || w.channelId === query.channelId) &&
        !w.isDeleted,
    );
    return { data: filtered, total: filtered.length, page: 1, limit: 100, totalPages: 1 };
  }
  public async updateInWorkspace(_w: string, _id: string, _p: UpdateN8nWorkflowPatch) {
    return null;
  }
  public async softDeleteInWorkspace() {
    return null;
  }
}

class InMemoryExecLogRepo implements IN8nExecutionLogRepository {
  public logs: IN8nExecutionLogDocument[] = [];
  public async upsertExecutionLog(data: UpsertN8nExecutionLogRecord) {
    const doc = new N8nExecutionLogModel({ ...data, isDeleted: false });
    this.logs.push(doc);
    return doc;
  }
  public async findByIdInWorkspace() {
    return null;
  }
  public async listByWorkspace(
    workspaceId: string,
    query: Partial<ListN8nExecutionsQueryInput> = {},
  ): Promise<PaginatedResult<IN8nExecutionLogDocument>> {
    const filtered = this.logs.filter(
      (l) => l.workspaceId === workspaceId && !l.isDeleted,
    );
    return {
      data: filtered.slice(0, query.limit ?? 5),
      total: filtered.length,
      page: 1,
      limit: query.limit ?? 5,
      totalPages: 1,
    };
  }
  public async getSummaryInWorkspace(workspaceId: string): Promise<ExecutionSummaryMetrics> {
    const matching = this.logs.filter((l) => l.workspaceId === workspaceId && !l.isDeleted);
    return {
      total: matching.length,
      succeeded: matching.filter((l) => l.status === 'SUCCEEDED').length,
      failed: matching.filter((l) => l.status === 'FAILED').length,
      running: matching.filter((l) => l.status === 'RUNNING').length,
      averageDurationMs: 0,
    };
  }
}

class InMemoryDlqRepo implements IDeadLetterRepository {
  public entries: IDeadLetterDocument[] = [];
  public async upsertEntry(data: CreateDeadLetterRecord) {
    const doc = new DeadLetterModel({ ...data, status: 'PENDING_REVIEW', isDeleted: false });
    this.entries.push(doc);
    return doc;
  }
  public async findByIdInWorkspace() {
    return null;
  }
  public async findByOriginalJobId() {
    return null;
  }
  public async listByWorkspace(
    _w: string,
    _q?: Partial<ListDlqQueryInput>,
  ): Promise<PaginatedResult<IDeadLetterDocument>> {
    return { data: [], total: 0, page: 1, limit: 20, totalPages: 1 };
  }
  public async countByStatusInWorkspace(workspaceId: string): Promise<DeadLetterStatusSummary> {
    const matching = this.entries.filter((e) => e.workspaceId === workspaceId && !e.isDeleted);
    return {
      pendingReview: matching.filter((e) => e.status === 'PENDING_REVIEW').length,
      replayed: matching.filter((e) => e.status === 'REPLAYED').length,
      discarded: matching.filter((e) => e.status === 'DISCARDED').length,
      total: matching.length,
    };
  }
  public async markAlertDispatched() {
    return;
  }
  public async markReplayed() {
    return null;
  }
  public async markDiscarded() {
    return null;
  }
}

class InMemoryAuditRepo implements IAuditLogRepository {
  public entries: IAuditLogDocument[] = [];
  public async createEntry(data: CreateAuditLogRecord) {
    const doc = new AuditLogModel({ ...data, createdAt: new Date() });
    this.entries.push(doc);
    return doc;
  }
  public async findById() {
    return null;
  }
  public async findManyByWorkspace(workspaceId: string): Promise<AuditLogPage> {
    const matching = this.entries.filter((e) => e.workspaceId === workspaceId);
    return { data: matching, total: matching.length, page: 1, limit: 8, totalPages: 1 };
  }
}

describe('Phase 75: Workspace Dashboard Overview API (/api/v1/workspaces/:workspaceId/dashboard)', () => {
  let app: express.Express;
  let workspaceId: string;
  let channelOneId: string;
  let channelTwoId: string;
  let memberToken: string;
  let outsiderToken: string;

  beforeEach(async () => {
    const workspaceRepo = new InMemoryWorkspaceRepository();
    const channelRepo = new InMemoryChannelRepository();
    const videoRepo = new InMemoryVideoRepository();
    const agentRunRepo = new InMemoryAgentRunRepository();
    const n8nWorkflowRepo = new InMemoryWorkflowRepo();
    const n8nExecRepo = new InMemoryExecLogRepo();
    const dlqRepo = new InMemoryDlqRepo();
    const auditRepo = new InMemoryAuditRepo();

    const ws = await workspaceRepo.createWorkspace({
      name: 'Studio Ops Alpha',
      slug: 'studio-ops-alpha',
      ownerId: 'owner-75',
      tier: SubscriptionTier.PRO,
      members: [{ userId: 'owner-75', role: UserRole.VIEWER, joinedAt: new Date() }],
      quotaConfig: {
        dailyQuotaLimit: 10000,
        reservedUploadQuota: 6000,
        circuitBreakerPercent: 85,
      },
    });
    workspaceId = String(ws._id);

    const ch1 = await channelRepo.upsertConnectedChannel({
      workspaceId,
      youtubeChannelId: 'UCphase75ch01',
      metadata: {
        title: 'Main Tech Channel',
        description: 'Primary engineering uploads',
        defaultLanguage: 'en',
        subscriberCount: 50000,
        viewCount: 1200000,
        videoCount: 40,
        country: 'US',
      },
      quotaBudget: {
        allocatedDailyUnits: 7000,
        usedTodayUnits: 1200,
        lastResetDatePst: '2026-12-06',
      },
      credentials: {
        accessTokenEncrypted: {
          iv: 'a',
          ciphertext: 'b',
          tag: 'c',
          encryptedAt: new Date(),
        },
        refreshTokenEncrypted: {
          iv: 'a',
          ciphertext: 'b',
          tag: 'c',
          encryptedAt: new Date(),
        },
        tokenExpiresAt: new Date(Date.now() + 3600_000),
        scopes: [],
      },
      isDefault: true,
    });
    channelOneId = String(ch1._id);

    const ch2 = await channelRepo.upsertConnectedChannel({
      workspaceId,
      youtubeChannelId: 'UCphase75ch02',
      metadata: {
        title: 'Shorts Clips',
        description: 'Short-form developer clips',
        defaultLanguage: 'en',
        subscriberCount: 12500,
        viewCount: 450000,
        videoCount: 25,
        country: 'US',
      },
      quotaBudget: {
        allocatedDailyUnits: 3000,
        usedTodayUnits: 400,
        lastResetDatePst: '2026-12-06',
      },
      credentials: {
        accessTokenEncrypted: {
          iv: 'a',
          ciphertext: 'b',
          tag: 'c',
          encryptedAt: new Date(),
        },
        refreshTokenEncrypted: {
          iv: 'a',
          ciphertext: 'b',
          tag: 'c',
          encryptedAt: new Date(),
        },
        tokenExpiresAt: new Date(Date.now() + 3600_000),
        scopes: [],
      },
      isDefault: false,
    });
    channelTwoId = String(ch2._id);

    await videoRepo.createDraftVideo({
      workspaceId,
      channelId: channelOneId,
      status: VideoPipelineStatus.SCHEDULED,
      metadata: {
        title: 'Launch Walkthrough',
        description: '',
        tags: [],
        categoryId: '28',
        privacyStatus: PrivacyStatus.PRIVATE,
        scheduledPublishTime: new Date('2026-12-10T15:00:00.000Z'),
        playlistIds: [],
      },
    });
    await videoRepo.createDraftVideo({
      workspaceId,
      channelId: channelTwoId,
      status: VideoPipelineStatus.IDEA,
      metadata: {
        title: 'Quick Tip #9',
        description: '',
        tags: [],
        categoryId: '28',
        privacyStatus: PrivacyStatus.PRIVATE,
        playlistIds: [],
      },
    });

    await agentRunRepo.createRun({
      workspaceId,
      channelId: channelOneId,
      agentType: AgentType.SEO,
      stage: VideoPipelineStatus.SEO_REVIEW,
      threadId: 'thread-75-1',
      checkpointThreadKey: 'cp-75-1',
      status: 'AWAITING_APPROVAL',
      input: {},
      rawOutput: '{}',
      stepTraces: [],
      tokenUsage: { promptTokens: 100, completionTokens: 50, totalTokens: 150 },
      costUsd: 0.01,
      durationMs: 250,
    });

    await n8nWorkflowRepo.createWorkflow({
      workspaceId,
      channelId: channelOneId,
      n8nWorkflowId: 'n8n-75-wf',
      name: 'Publish Announcer',
      triggerEvents: ['video.published'],
      active: true,
      nodeCount: 2,
      nodesSummary: [],
      blueprintSnapshot: {
        name: 'Publish Announcer',
        active: true,
        nodes: [],
        connections: {},
        settings: {},
      },
      syncStatus: 'SYNCED',
    });

    await n8nExecRepo.upsertExecutionLog({
      workspaceId,
      workflowId: 'wf-75',
      n8nWorkflowId: 'n8n-75-wf',
      workflowName: 'Publish Announcer',
      n8nExecutionId: 'exec-75-1',
      status: 'SUCCEEDED',
      mode: 'webhook',
      startedAt: new Date('2026-12-06T12:00:00.000Z'),
      durationMs: 310,
      nodeLogs: [],
      syncedAt: new Date(),
    });

    await dlqRepo.upsertEntry({
      workspaceId,
      originalJobId: 'job-75-dlq',
      queueName: QueueName.VIDEO_PUBLISH,
      jobName: 'publish-video',
      payload: {},
      errorMessage: 'Timeout',
      errorCode: 'ETIMEDOUT',
      retryable: true,
      attemptsMade: 3,
      attemptLogs: [],
    });

    await auditRepo.createEntry({
      workspaceId,
      userId: 'owner-75',
      action: AuditAction.APPROVE,
      targetType: AuditTarget.VIDEO,
      targetId: 'vid-75-1',
    });

    const dashboardService = new DashboardService({
      workspaceRepo,
      channelRepo,
      videoRepo,
      agentRunRepo,
      n8nWorkflowRepo,
      n8nExecRepo,
      dlqRepo,
      auditRepo,
      quotaTracker: {
        getWorkspaceQuotaStatus: async () => ({
          workspaceId,
          datePst: '2026-12-06',
          nextResetAt: '2026-12-07T08:00:00.000Z',
          usedUnits: 1600,
          dailyQuotaLimit: 10000,
          reservedUploadQuota: 6000,
          generalAvailableLimit: 4000,
          remainingTotalUnits: 8400,
          remainingGeneralUnits: 2400,
          remainingUploadUnits: 6000,
          circuitBreakerPercent: 85,
          circuitBreakerThresholdUnits: 8500,
          percentUsed: 16,
          circuitBreakerOpen: false,
          channels: [],
        }),
      },
    });

    const auditService = new AuditService(auditRepo);
    const appInstance = express();
    appInstance.use(express.json());
    appInstance.use(requestIdMiddleware);
    appInstance.use(
      '/api/v1/workspaces',
      createWorkspaceRouter(
        new WorkspaceController(),
        createRequireWorkspaceMember(workspaceRepo),
        new AuditController(auditService),
        new DashboardController(dashboardService),
      ),
    );
    appInstance.use(errorMiddleware);
    app = appInstance;

    memberToken = signAccessToken({
      sub: 'owner-75',
      email: 'member@ytstudio.local',
      role: UserRole.VIEWER,
    });
    outsiderToken = signAccessToken({
      sub: 'outsider-75',
      email: 'outsider@ytstudio.local',
      role: UserRole.OWNER,
    });
  });

  it('aggregates workspace channels, video pipeline, quota, HITL approvals, n8n health, and audit activity', async () => {
    const res = await request(app)
      .get(`/api/v1/workspaces/${workspaceId}/dashboard`)
      .set('Authorization', `Bearer ${memberToken}`)
      .set('x-workspace-id', workspaceId);

    expect(res.status).toBe(200);
    const overview = res.body.data.overview;
    expect(overview.workspace.name).toBe('Studio Ops Alpha');
    expect(overview.channels).toMatchObject({
      total: 2,
      active: 2,
      totalSubscribers: 62500,
      totalViews: 1650000,
    });
    expect(overview.pipeline.totalVideos).toBe(2);
    expect(overview.pipeline.byStage[VideoPipelineStatus.SCHEDULED]).toBe(1);
    expect(overview.pipeline.byStage[VideoPipelineStatus.IDEA]).toBe(1);
    expect(overview.upcomingSchedules).toHaveLength(1);
    expect(overview.quota).toMatchObject({
      usedUnits: 1600,
      remainingUploadUnits: 6000,
      circuitBreakerOpen: false,
    });
    expect(overview.ai.awaitingApprovalCount).toBe(1);
    expect(overview.automation).toMatchObject({
      activeWorkflows: 1,
      totalExecutions: 1,
      dlqPendingCount: 1,
    });
    expect(overview.recentActivity).toHaveLength(1);
  });

  it('supports channelId scoping and rejects non-member workspace requests with 403', async () => {
    const scoped = await request(app)
      .get(`/api/v1/workspaces/${workspaceId}/dashboard?channelId=${channelTwoId}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .set('x-workspace-id', workspaceId);

    expect(scoped.status).toBe(200);
    expect(scoped.body.data.overview.channels.totalSubscribers).toBe(12500);
    expect(scoped.body.data.overview.pipeline.totalVideos).toBe(1);
    expect(scoped.body.data.overview.upcomingSchedules).toHaveLength(0);
    expect(scoped.body.data.overview.ai.awaitingApprovalCount).toBe(0);

    const forbidden = await request(app)
      .get(`/api/v1/workspaces/${workspaceId}/dashboard`)
      .set('Authorization', `Bearer ${outsiderToken}`)
      .set('x-workspace-id', workspaceId);

    expect(forbidden.status).toBe(403);
  });
});
