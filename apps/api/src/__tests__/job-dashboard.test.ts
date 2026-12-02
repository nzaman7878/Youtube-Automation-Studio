import { beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import {
  JobStatus,
  QueueName,
  SubscriptionTier,
  UserRole,
  type ListDlqQueryInput,
  type ListJobsQueryInput,
  type ListScheduledTasksQueryInput,
} from '@yt-studio/shared';
import { AuditLogModel, type IAuditLogDocument } from '../models/audit-log.model.js';
import {
  DeadLetterModel,
  type IDeadLetterDocument,
} from '../models/dead-letter.model.js';
import {
  BackgroundJobModel,
  type IBackgroundJobDocument,
} from '../models/job.model.js';
import {
  ScheduledTaskModel,
  type IScheduledTaskDocument,
} from '../models/schedule.model.js';
import { WorkspaceModel, type IWorkspaceDocument } from '../models/workspace.model.js';
import {
  type AuditLogPage,
  type CreateAuditLogRecord,
  type IAuditLogRepository,
} from '../repositories/audit-log.repository.js';
import { type PaginatedResult } from '../repositories/base.repository.js';
import {
  type CreateDeadLetterRecord,
  type DeadLetterStatusSummary,
  type IDeadLetterRepository,
} from '../repositories/dead-letter.repository.js';
import {
  computeObservabilityDetailsFromDocs,
  createEmptyJobStatusCounts,
  type CreateBackgroundJobRecord,
  type IJobRepository,
  type RecordJobAttemptFailureInput,
  type WorkspaceJobMetricsResult,
} from '../repositories/job.repository.js';
import {
  type CreateScheduledTaskRecord,
  type IScheduledTaskRepository,
  type RecordScheduleExecutionInput,
  type ScheduleEnabledSummary,
  type UpdateScheduledTaskPatch,
} from '../repositories/schedule.repository.js';
import {
  type CreateWorkspaceRecord,
  type IWorkspaceRepository,
} from '../repositories/workspace.repository.js';
import { JobDashboardController } from '../controllers/job-dashboard.controller.js';
import { errorMiddleware } from '../middlewares/error.middleware.js';
import { requestIdMiddleware } from '../middlewares/request-id.middleware.js';
import { createRequireWorkspaceMember } from '../middlewares/workspace.middleware.js';
import { createJobsRouter } from '../routes/job.routes.js';
import {
  AlertDispatcherService,
  LogAlertChannel,
} from '../services/alert-dispatcher.service.js';
import { AuditService } from '../services/audit.service.js';
import { DeadLetterService } from '../services/dead-letter.service.js';
import { InMemoryIdempotencyStore } from '../services/idempotency-store.js';
import { IdempotencyService } from '../services/idempotency.service.js';
import { JobDashboardService } from '../services/job-dashboard.service.js';
import { JobLifecycleService } from '../services/job-lifecycle.service.js';
import { SchedulerService } from '../services/scheduler.service.js';
import { signAccessToken } from '../utils/jwt.js';

class InMemoryJobRepository implements IJobRepository {
  public jobs: IBackgroundJobDocument[] = [];

  public async createJob(data: CreateBackgroundJobRecord): Promise<IBackgroundJobDocument> {
    const doc = new BackgroundJobModel({
      ...data,
      status: JobStatus.QUEUED,
      progressPercent: 0,
      attemptsMade: 0,
      attemptLogs: [],
      queuedAt: data.queuedAt ?? new Date(),
      isDeleted: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    this.jobs.push(doc);
    return doc;
  }

  public async findByIdInWorkspace(workspaceId: string, jobId: string) {
    return (
      this.jobs.find(
        (j) => String(j._id) === jobId && j.workspaceId === workspaceId && !j.isDeleted,
      ) ?? null
    );
  }

  public async findByIdempotencyKey(workspaceId: string, idempotencyKey: string) {
    return (
      this.jobs.find(
        (j) =>
          j.workspaceId === workspaceId &&
          j.idempotencyKey === idempotencyKey &&
          !j.isDeleted,
      ) ?? null
    );
  }

  public async listByWorkspace(
    workspaceId: string,
    query: Partial<ListJobsQueryInput> = {},
  ): Promise<PaginatedResult<IBackgroundJobDocument>> {
    const needle = query.search?.toLowerCase();
    const filtered = this.jobs.filter((j) => {
      if (j.workspaceId !== workspaceId || j.isDeleted) return false;
      if (query.queueName && j.queueName !== query.queueName) return false;
      if (query.status && j.status !== query.status) return false;
      if (query.channelId && j.channelId !== query.channelId) return false;
      if (query.jobName && j.jobName !== query.jobName) return false;
      if (needle) {
        const hay = `${j.jobName} ${j.lastError ?? ''} ${j.idempotencyKey ?? ''}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const start = (page - 1) * limit;
    return {
      data: filtered.slice(start, start + limit),
      total: filtered.length,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(filtered.length / limit)),
    };
  }

  public async markActive(jobId: string, attemptNumber: number, now: Date = new Date()) {
    const existing = this.jobs.find((j) => String(j._id) === jobId && !j.isDeleted);
    if (!existing) return null;
    existing.status = JobStatus.ACTIVE;
    existing.attemptsMade = Math.max(existing.attemptsMade, attemptNumber);
    existing.startedAt = existing.startedAt ?? now;
    return existing;
  }

  public async updateProgress(jobId: string, progressPercent: number, message?: string) {
    const existing = this.jobs.find((j) => String(j._id) === jobId && !j.isDeleted);
    if (!existing) return null;
    existing.progressPercent = progressPercent;
    existing.progressMessage = message;
    return existing;
  }

  public async markCompleted(
    jobId: string,
    result?: Record<string, unknown>,
    durationMs?: number,
    now: Date = new Date(),
  ) {
    const existing = this.jobs.find((j) => String(j._id) === jobId && !j.isDeleted);
    if (!existing) return null;
    existing.status = JobStatus.COMPLETED;
    existing.progressPercent = 100;
    existing.result = result;
    existing.completedAt = now;
    existing.attemptLogs.push({
      attemptNumber: Math.max(1, existing.attemptsMade),
      startedAt: existing.startedAt ?? now,
      finishedAt: now,
      durationMs,
      status: 'SUCCEEDED',
      retryable: true,
    });
    return existing;
  }

  public async recordAttemptFailure(
    jobId: string,
    failure: RecordJobAttemptFailureInput,
    now: Date = new Date(),
  ) {
    const existing = this.jobs.find((j) => String(j._id) === jobId && !j.isDeleted);
    if (!existing) return null;
    existing.attemptsMade = Math.max(existing.attemptsMade, failure.attemptNumber);
    existing.status = failure.nextStatus;
    existing.lastError = failure.errorMessage;
    existing.lastErrorCode = failure.errorCode;
    existing.nextRetryAt = failure.nextRetryAt;
    if (failure.nextStatus === JobStatus.FAILED || failure.nextStatus === JobStatus.DEAD_LETTER) {
      existing.failedAt = now;
    }
    return existing;
  }

  public async requeueForRetry(workspaceId: string, jobId: string, now: Date = new Date()) {
    const existing = await this.findByIdInWorkspace(workspaceId, jobId);
    if (!existing) return null;
    existing.status = JobStatus.QUEUED;
    existing.progressPercent = 0;
    existing.nextRetryAt = undefined;
    existing.failedAt = undefined;
    existing.queuedAt = now;
    if (existing.attemptsMade >= existing.retryPolicy.maxAttempts) {
      existing.retryPolicy = {
        ...existing.retryPolicy,
        maxAttempts: existing.attemptsMade + 1,
      };
    }
    return existing;
  }

  public async markCancelledInWorkspace(
    workspaceId: string,
    jobId: string,
    reason?: string,
    now: Date = new Date(),
  ) {
    const existing = await this.findByIdInWorkspace(workspaceId, jobId);
    if (!existing) return null;
    existing.status = JobStatus.CANCELLED;
    existing.nextRetryAt = undefined;
    existing.failedAt = now;
    if (reason) existing.progressMessage = `Cancelled: ${reason}`;
    return existing;
  }

  public async markDeadLettered(workspaceId: string, jobId: string, now: Date = new Date()) {
    const existing = await this.findByIdInWorkspace(workspaceId, jobId);
    if (!existing) return null;
    existing.status = JobStatus.DEAD_LETTER;
    existing.failedAt = existing.failedAt ?? now;
    return existing;
  }

  public async findRetryDueJobs() {
    return [];
  }

  public async getWorkspaceJobMetrics(workspaceId: string): Promise<WorkspaceJobMetricsResult> {
    const byStatus = createEmptyJobStatusCounts();
    const byQueue = Object.values(QueueName).reduce(
      (acc, q) => {
        acc[q] = { total: 0, byStatus: createEmptyJobStatusCounts() };
        return acc;
      },
      {} as Record<QueueName, { total: number; byStatus: ReturnType<typeof createEmptyJobStatusCounts> }>,
    );

    let total = 0;
    for (const job of this.jobs) {
      if (job.workspaceId !== workspaceId || job.isDeleted) continue;
      total += 1;
      byStatus[job.status] += 1;
      byQueue[job.queueName].total += 1;
      byQueue[job.queueName].byStatus[job.status] += 1;
    }

    return { total, byStatus, byQueue };
  }

  public async getWorkspaceObservabilityDetails(
    workspaceId: string,
    staleBefore: Date,
    now: Date = new Date(),
  ) {
    return computeObservabilityDetailsFromDocs(this.jobs, workspaceId, staleBefore, now);
  }
}

class InMemoryDeadLetterRepository implements IDeadLetterRepository {
  public entries: IDeadLetterDocument[] = [];

  public async upsertEntry(data: CreateDeadLetterRecord): Promise<IDeadLetterDocument> {
    const doc = new DeadLetterModel({
      ...data,
      status: 'PENDING_REVIEW',
      alertDispatched: data.alertDispatched ?? false,
      deadLetteredAt: data.deadLetteredAt ?? new Date(),
      isDeleted: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    this.entries.push(doc);
    return doc;
  }

  public async findByIdInWorkspace(workspaceId: string, dlqId: string) {
    return (
      this.entries.find(
        (e) => String(e._id) === dlqId && e.workspaceId === workspaceId && !e.isDeleted,
      ) ?? null
    );
  }

  public async findByOriginalJobId(workspaceId: string, originalJobId: string) {
    return (
      this.entries.find(
        (e) =>
          e.workspaceId === workspaceId &&
          e.originalJobId === originalJobId &&
          !e.isDeleted,
      ) ?? null
    );
  }

  public async listByWorkspace(
    workspaceId: string,
    query: Partial<ListDlqQueryInput> = {},
  ): Promise<PaginatedResult<IDeadLetterDocument>> {
    const filtered = this.entries.filter((e) => {
      if (e.workspaceId !== workspaceId || e.isDeleted) return false;
      if (query.queueName && e.queueName !== query.queueName) return false;
      if (query.status && e.status !== query.status) return false;
      return true;
    });
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const start = (page - 1) * limit;
    return {
      data: filtered.slice(start, start + limit),
      total: filtered.length,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(filtered.length / limit)),
    };
  }

  public async countByStatusInWorkspace(workspaceId: string): Promise<DeadLetterStatusSummary> {
    const active = this.entries.filter((e) => e.workspaceId === workspaceId && !e.isDeleted);
    return {
      pendingReview: active.filter((e) => e.status === 'PENDING_REVIEW').length,
      replayed: active.filter((e) => e.status === 'REPLAYED').length,
      discarded: active.filter((e) => e.status === 'DISCARDED').length,
      total: active.length,
    };
  }

  public async markAlertDispatched(dlqId: string) {
    const doc = this.entries.find((e) => String(e._id) === dlqId);
    if (doc) doc.alertDispatched = true;
  }

  public async markReplayed(
    workspaceId: string,
    dlqId: string,
    replayedJobId: string,
    actorUserId?: string,
    note?: string,
    now: Date = new Date(),
  ) {
    const existing = await this.findByIdInWorkspace(workspaceId, dlqId);
    if (!existing) return null;
    existing.status = 'REPLAYED';
    existing.replayedJobId = replayedJobId;
    existing.resolvedByUserId = actorUserId;
    existing.resolvedAt = now;
    existing.resolutionNote = note;
    return existing;
  }

  public async markDiscarded(
    workspaceId: string,
    dlqId: string,
    actorUserId?: string,
    note?: string,
    now: Date = new Date(),
  ) {
    const existing = await this.findByIdInWorkspace(workspaceId, dlqId);
    if (!existing) return null;
    existing.status = 'DISCARDED';
    existing.resolvedByUserId = actorUserId;
    existing.resolvedAt = now;
    existing.resolutionNote = note;
    return existing;
  }
}

class InMemoryScheduledTaskRepository implements IScheduledTaskRepository {
  public tasks: IScheduledTaskDocument[] = [];

  public async createTask(data: CreateScheduledTaskRecord) {
    const doc = new ScheduledTaskModel({
      ...data,
      runCount: 0,
      isDeleted: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    this.tasks.push(doc);
    return doc;
  }

  public async findByIdInWorkspace(workspaceId: string, scheduleId: string) {
    return (
      this.tasks.find(
        (t) => String(t._id) === scheduleId && t.workspaceId === workspaceId && !t.isDeleted,
      ) ?? null
    );
  }

  public async findByNameInWorkspace(workspaceId: string, name: string) {
    return (
      this.tasks.find(
        (t) => t.workspaceId === workspaceId && t.name === name && !t.isDeleted,
      ) ?? null
    );
  }

  public async listByWorkspace(
    workspaceId: string,
    query: Partial<ListScheduledTasksQueryInput> = {},
  ): Promise<PaginatedResult<IScheduledTaskDocument>> {
    const filtered = this.tasks.filter((t) => {
      if (t.workspaceId !== workspaceId || t.isDeleted) return false;
      if (query.queueName && t.queueName !== query.queueName) return false;
      if (query.enabled !== undefined && t.enabled !== query.enabled) return false;
      return true;
    });
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const start = (page - 1) * limit;
    return {
      data: filtered.slice(start, start + limit),
      total: filtered.length,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(filtered.length / limit)),
    };
  }

  public async countEnabledSummaryInWorkspace(workspaceId: string): Promise<ScheduleEnabledSummary> {
    const active = this.tasks.filter((t) => t.workspaceId === workspaceId && !t.isDeleted);
    const enabled = active.filter((t) => t.enabled).length;
    return { enabled, disabled: active.length - enabled, total: active.length };
  }

  public async updateTaskInWorkspace(
    workspaceId: string,
    scheduleId: string,
    patch: UpdateScheduledTaskPatch,
  ) {
    const existing = await this.findByIdInWorkspace(workspaceId, scheduleId);
    if (!existing) return null;
    if (patch.name !== undefined) existing.name = patch.name;
    if (patch.cronExpression !== undefined) existing.cronExpression = patch.cronExpression;
    if (patch.timezone !== undefined) existing.timezone = patch.timezone;
    if (patch.payload !== undefined) existing.payload = patch.payload;
    if (patch.enabled !== undefined) existing.enabled = patch.enabled;
    if (patch.nextRunAt !== undefined) existing.nextRunAt = patch.nextRunAt;
    return existing;
  }

  public async findDueTasks() {
    return [];
  }

  public async recordExecution(scheduleId: string, execution: RecordScheduleExecutionInput) {
    const existing = this.tasks.find((t) => String(t._id) === scheduleId && !t.isDeleted);
    if (!existing) return null;
    existing.lastRunAt = execution.executedAt;
    existing.nextRunAt = execution.nextRunAt;
    existing.runCount += 1;
    existing.lastJobId = execution.lastJobId;
    existing.lastError = execution.lastError;
    return existing;
  }

  public async softDeleteInWorkspace(workspaceId: string, scheduleId: string) {
    const existing = await this.findByIdInWorkspace(workspaceId, scheduleId);
    if (!existing) return null;
    existing.isDeleted = true;
    existing.enabled = false;
    existing.deletedAt = new Date();
    return existing;
  }
}

class InMemoryWorkspaceRepository implements IWorkspaceRepository {
  public workspaces: IWorkspaceDocument[] = [];
  public async findById(id: string) {
    return this.workspaces.find((w) => String(w._id) === id && !w.isDeleted) ?? null;
  }
  public async findBySlug(slug: string) {
    return this.workspaces.find((w) => w.slug === slug && !w.isDeleted) ?? null;
  }
  public async existsBySlug(slug: string) {
    return this.workspaces.some((w) => w.slug === slug && !w.isDeleted);
  }
  public async findAllForUser(userId: string) {
    return this.workspaces.filter(
      (w) => !w.isDeleted && w.members.some((m) => m.userId === userId),
    );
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

class InMemoryAuditLogRepository implements IAuditLogRepository {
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

describe('Phase 46: Job dashboard API', () => {
  let app: express.Express;
  let jobRepo: InMemoryJobRepository;
  let dlqRepo: InMemoryDeadLetterRepository;
  let scheduleRepo: InMemoryScheduledTaskRepository;
  let workspaceRepo: InMemoryWorkspaceRepository;
  let auditRepo: InMemoryAuditLogRepository;
  let lifecycle: JobLifecycleService;
  let dlqService: DeadLetterService;
  let scheduler: SchedulerService;
  let workspaceId: string;
  let otherWorkspaceId: string;
  let adminToken: string;
  let editorToken: string;
  let viewerToken: string;
  let outsiderToken: string;

  beforeEach(async () => {
    jobRepo = new InMemoryJobRepository();
    dlqRepo = new InMemoryDeadLetterRepository();
    scheduleRepo = new InMemoryScheduledTaskRepository();
    workspaceRepo = new InMemoryWorkspaceRepository();
    auditRepo = new InMemoryAuditLogRepository();

    const audit = new AuditService(auditRepo);
    lifecycle = new JobLifecycleService({ jobRepo, audit });
    const alerts = new AlertDispatcherService({ channels: [new LogAlertChannel()] });
    dlqService = new DeadLetterService({ dlqRepo, jobRepo, lifecycle, alerts, audit });
    const idempotency = new IdempotencyService(new InMemoryIdempotencyStore());
    scheduler = new SchedulerService({
      scheduleRepo,
      jobLifecycle: lifecycle,
      idempotency,
      audit,
    });
    const dashboard = new JobDashboardService({ jobRepo, dlqRepo, scheduleRepo });

    const defaultQuotaConfig = {
      dailyQuotaLimit: 10000,
      reservedUploadQuota: 6000,
      circuitBreakerPercent: 85,
    };

    const ws1 = await workspaceRepo.createWorkspace({
      name: 'Creator Studio',
      slug: 'creator-studio',
      ownerId: 'user-admin',
      tier: SubscriptionTier.PRO,
      members: [
        { userId: 'user-admin', role: UserRole.ADMIN, joinedAt: new Date() },
        { userId: 'user-editor', role: UserRole.EDITOR, joinedAt: new Date() },
        { userId: 'user-viewer', role: UserRole.VIEWER, joinedAt: new Date() },
      ],
      quotaConfig: defaultQuotaConfig,
    });
    workspaceId = String(ws1._id);

    const ws2 = await workspaceRepo.createWorkspace({
      name: 'Other Studio',
      slug: 'other-studio',
      ownerId: 'user-outsider',
      tier: SubscriptionTier.STARTER,
      members: [{ userId: 'user-outsider', role: UserRole.OWNER, joinedAt: new Date() }],
      quotaConfig: defaultQuotaConfig,
    });
    otherWorkspaceId = String(ws2._id);

    adminToken = signAccessToken({
      sub: 'user-admin',
      email: 'admin@studio.dev',
      role: UserRole.ADMIN,
    });
    editorToken = signAccessToken({
      sub: 'user-editor',
      email: 'editor@studio.dev',
      role: UserRole.EDITOR,
    });
    viewerToken = signAccessToken({
      sub: 'user-viewer',
      email: 'viewer@studio.dev',
      role: UserRole.VIEWER,
    });
    outsiderToken = signAccessToken({
      sub: 'user-outsider',
      email: 'outsider@studio.dev',
      role: UserRole.OWNER,
    });

    const controller = new JobDashboardController({
      dashboard,
      lifecycle,
      dlq: dlqService,
      scheduler,
    });
    const guard = createRequireWorkspaceMember(workspaceRepo);

    app = express();
    app.use(requestIdMiddleware);
    app.use(express.json());
    app.use('/api/v1/jobs', createJobsRouter(controller, guard));
    app.use(errorMiddleware);
  });

  it('serves aggregated dashboard summary, queue metrics, and filtered/searchable job lists with tenant isolation', async () => {
    const job1 = await lifecycle.createTrackedJob({
      workspaceId,
      channelId: 'ch-1',
      queueName: QueueName.VIDEO_UPLOAD,
      jobName: 'video.upload',
      payload: { videoId: 'v-1' },
    });
    await lifecycle.markActive(String(job1['id']), 1);
    await lifecycle.markCompleted(String(job1['id']), { ok: true }, 120);

    const job2 = await lifecycle.createTrackedJob({
      workspaceId,
      channelId: 'ch-2',
      queueName: QueueName.CHANNEL_SYNC,
      jobName: 'channel.sync',
      payload: { channelId: 'ch-2' },
    });

    const job3 = await lifecycle.createTrackedJob({
      workspaceId,
      channelId: 'ch-2',
      queueName: QueueName.VIDEO_PUBLISH,
      jobName: 'video.publish',
      payload: { videoId: 'v-3' },
    });
    await lifecycle.handleAttemptFailure(
      workspaceId,
      String(job3['id']),
      Object.assign(new Error('YouTube quota exceeded during publish'), {
        code: 'BAD_REQUEST',
        retryable: false,
      }),
      1,
    );

    // Other workspace noise must stay completely isolated
    await lifecycle.createTrackedJob({
      workspaceId: otherWorkspaceId,
      queueName: QueueName.AI_GENERATION,
      jobName: 'ai.script',
      payload: {},
    });

    const summaryRes = await request(app)
      .get('/api/v1/jobs/summary')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);

    expect(summaryRes.status).toBe(200);
    expect(summaryRes.body.data.summary.totalJobs).toBe(3);
    expect(summaryRes.body.data.summary.byStatus[JobStatus.COMPLETED]).toBe(1);
    expect(summaryRes.body.data.summary.byStatus[JobStatus.QUEUED]).toBe(1);
    expect(summaryRes.body.data.summary.byStatus[JobStatus.FAILED]).toBe(1);
    expect(summaryRes.body.data.summary.queues).toHaveLength(Object.values(QueueName).length);

    const queuesRes = await request(app)
      .get('/api/v1/jobs/queues')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);
    expect(queuesRes.status).toBe(200);
    const uploadQueue = queuesRes.body.data.queues.find(
      (q: { queueName: QueueName }) => q.queueName === QueueName.VIDEO_UPLOAD,
    );
    expect(uploadQueue.total).toBe(1);
    expect(uploadQueue.byStatus[JobStatus.COMPLETED]).toBe(1);

    // Filter + text search
    const searchRes = await request(app)
      .get('/api/v1/jobs?search=quota&status=FAILED')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);
    expect(searchRes.status).toBe(200);
    expect(searchRes.body.data).toHaveLength(1);
    expect(searchRes.body.data[0].id).toBe(job3['id']);

    // Detail endpoint
    const detailRes = await request(app)
      .get(`/api/v1/jobs/${String(job2['id'])}`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.data.job.jobName).toBe('channel.sync');

    // Cross-workspace isolation returns 403 for outsider trying workspaceId header
    const crossTenantRes = await request(app)
      .get('/api/v1/jobs')
      .set('Authorization', `Bearer ${outsiderToken}`)
      .set('x-workspace-id', workspaceId);
    expect(crossTenantRes.status).toBe(403);
  });

  it('enforces RBAC on job retry and cancel, transitions statuses safely, and rejects invalid cancellations', async () => {
    const queuedJob = await lifecycle.createTrackedJob({
      workspaceId,
      queueName: QueueName.AI_GENERATION,
      jobName: 'ai.seo',
      payload: { videoId: 'v-seo' },
    });
    const failedJob = await lifecycle.createTrackedJob({
      workspaceId,
      queueName: QueueName.VIDEO_PUBLISH,
      jobName: 'video.publish',
      payload: { videoId: 'v-pub' },
    });
    await lifecycle.handleAttemptFailure(
      workspaceId,
      String(failedJob['id']),
      Object.assign(new Error('Auth failed'), { code: 'BAD_REQUEST', retryable: false }),
      1,
    );

    const activeJob = await lifecycle.createTrackedJob({
      workspaceId,
      queueName: QueueName.CHANNEL_SYNC,
      jobName: 'channel.sync',
      payload: {},
    });
    await lifecycle.markActive(String(activeJob['id']), 1);

    // EDITOR lacks WORKFLOW_MANAGE -> 403
    const forbiddenRetry = await request(app)
      .post(`/api/v1/jobs/${String(failedJob['id'])}/retry`)
      .set('Authorization', `Bearer ${editorToken}`)
      .set('x-workspace-id', workspaceId);
    expect(forbiddenRetry.status).toBe(403);

    // ADMIN can retry failed job (even with empty body)
    const retryRes = await request(app)
      .post(`/api/v1/jobs/${String(failedJob['id'])}/retry`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-workspace-id', workspaceId);
    expect(retryRes.status).toBe(200);
    expect(retryRes.body.data.job.status).toBe(JobStatus.QUEUED);

    // ADMIN can cancel queued job with reason
    const cancelRes = await request(app)
      .post(`/api/v1/jobs/${String(queuedJob['id'])}/cancel`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-workspace-id', workspaceId)
      .send({ reason: 'Superseded by manual edit' });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.data.job.status).toBe(JobStatus.CANCELLED);

    // Cannot cancel an ACTIVE job -> 409
    const activeCancel = await request(app)
      .post(`/api/v1/jobs/${String(activeJob['id'])}/cancel`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-workspace-id', workspaceId)
      .send({});
    expect(activeCancel.status).toBe(409);
  });

  it('lists, inspects, replays, and discards DLQ entries via API with conflict checks', async () => {
    const deadJob = await lifecycle.createTrackedJob({
      workspaceId,
      queueName: QueueName.VIDEO_UPLOAD,
      jobName: 'video.upload',
      payload: { videoId: 'v-dlq-1' },
    });
    const archived1 = await dlqService.archiveFailedJob(jobRepo.jobs[0]!, {
      errorMessage: 'Permanent upload IO error',
      errorCode: 'UPLOAD_ABORTED',
      retryable: false,
      attemptsMade: 5,
    });
    expect(deadJob['id']).toBeDefined();

    await lifecycle.createTrackedJob({
      workspaceId,
      queueName: QueueName.ANALYTICS_INGEST,
      jobName: 'analytics.daily_ingest',
      payload: { channelId: 'ch-9' },
    });
    const archived2 = await dlqService.archiveFailedJob(jobRepo.jobs[1]!, {
      errorMessage: 'Channel suspended',
      errorCode: 'CHANNEL_SUSPENDED',
      retryable: false,
      attemptsMade: 4,
    });

    const dlqId1 = String(archived1.entry['id']);
    const dlqId2 = String(archived2.entry['id']);

    const listRes = await request(app)
      .get('/api/v1/jobs/dlq?status=PENDING_REVIEW')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data).toHaveLength(2);

    const getRes = await request(app)
      .get(`/api/v1/jobs/dlq/${dlqId1}`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);
    expect(getRes.status).toBe(200);
    expect(getRes.body.data.entry.errorCode).toBe('UPLOAD_ABORTED');

    const replayRes = await request(app)
      .post(`/api/v1/jobs/dlq/${dlqId1}/replay`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-workspace-id', workspaceId)
      .send({ note: 'Re-queued after storage fix' });
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.data.entry.status).toBe('REPLAYED');
    expect(replayRes.body.data.replayedJob.status).toBe(JobStatus.QUEUED);

    // Replaying twice returns 409
    const doubleReplay = await request(app)
      .post(`/api/v1/jobs/dlq/${dlqId1}/replay`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-workspace-id', workspaceId);
    expect(doubleReplay.status).toBe(409);

    const discardRes = await request(app)
      .post(`/api/v1/jobs/dlq/${dlqId2}/discard`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-workspace-id', workspaceId)
      .send({ note: 'Obsolete channel' });
    expect(discardRes.status).toBe(200);
    expect(discardRes.body.data.entry.status).toBe('DISCARDED');

    const summaryRes = await request(app)
      .get('/api/v1/jobs/summary')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);
    expect(summaryRes.body.data.summary.dlq).toEqual({
      pendingReview: 0,
      replayed: 1,
      discarded: 1,
      total: 2,
    });
  });

  it('creates, seeds, lists, updates, manually triggers, and deletes cron schedules via API', async () => {
    const createRes = await request(app)
      .post('/api/v1/jobs/schedules')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        name: 'custom-night-sync',
        queueName: QueueName.CHANNEL_SYNC,
        jobName: 'channel.sync_all',
        cronExpression: '0 2 * * *',
        timezone: 'America/New_York',
        payload: { scope: 'full' },
      });

    expect(createRes.status).toBe(201);
    const scheduleId = String(createRes.body.data.schedule.id);

    const seedRes = await request(app)
      .post('/api/v1/jobs/schedules/seed-defaults')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-workspace-id', workspaceId)
      .send({});
    expect(seedRes.status).toBe(201);
    expect(seedRes.body.data.schedules).toHaveLength(3);

    const listRes = await request(app)
      .get('/api/v1/jobs/schedules?enabled=true')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data).toHaveLength(4);

    const triggerRes = await request(app)
      .post(`/api/v1/jobs/schedules/${scheduleId}/trigger`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-workspace-id', workspaceId);
    expect(triggerRes.status).toBe(200);
    expect(triggerRes.body.data.job.jobName).toBe('channel.sync_all');
    expect(triggerRes.body.data.job.payload.triggeredManually).toBe(true);
    expect(triggerRes.body.data.schedule.runCount).toBe(1);

    const patchRes = await request(app)
      .patch(`/api/v1/jobs/schedules/${scheduleId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-workspace-id', workspaceId)
      .send({ enabled: false });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.data.schedule.enabled).toBe(false);

    const deleteRes = await request(app)
      .delete(`/api/v1/jobs/schedules/${scheduleId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-workspace-id', workspaceId);
    expect(deleteRes.status).toBe(200);
    expect(deleteRes.body.data.deleted).toBe(true);

    const summaryRes = await request(app)
      .get('/api/v1/jobs/summary')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);
    expect(summaryRes.body.data.summary.schedules).toEqual({
      enabled: 3,
      disabled: 0,
      total: 3,
    });
  });
});
