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
import { InMemoryRealtimeBus } from '../services/realtime-bus.js';
import { RealtimeService } from '../services/realtime.service.js';
import { SchedulerService } from '../services/scheduler.service.js';
import { signAccessToken } from '../utils/jwt.js';

class InMemoryJobRepository implements IJobRepository {
  public jobs: IBackgroundJobDocument[] = [];
  public async createJob(data: CreateBackgroundJobRecord) {
    const doc = new BackgroundJobModel({
      ...data,
      status: JobStatus.QUEUED,
      progressPercent: 0,
      attemptsMade: 0,
      attemptLogs: [],
      queuedAt: data.queuedAt ?? new Date(),
      isDeleted: false,
      createdAt: data.queuedAt ?? new Date(),
      updatedAt: data.queuedAt ?? new Date(),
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
  public async findByIdempotencyKey() {
    return null;
  }
  public async listByWorkspace(
    _workspaceId: string,
    _query?: Partial<ListJobsQueryInput>,
  ): Promise<PaginatedResult<IBackgroundJobDocument>> {
    return { data: [], total: 0, page: 1, limit: 20, totalPages: 1 };
  }
  public async markActive(jobId: string, attemptNumber: number, now: Date = new Date()) {
    const existing = this.jobs.find((j) => String(j._id) === jobId && !j.isDeleted);
    if (!existing) return null;
    existing.status = JobStatus.ACTIVE;
    existing.attemptsMade = attemptNumber;
    existing.startedAt = existing.startedAt ?? now;
    existing.updatedAt = now;
    return existing;
  }
  public async updateProgress() {
    return null;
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
    existing.updatedAt = now;
    existing.attemptLogs.push({
      attemptNumber: Math.max(1, existing.attemptsMade),
      startedAt: existing.startedAt ?? now,
      finishedAt: now,
      durationMs: durationMs ?? 0,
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
    existing.status = failure.nextStatus;
    existing.attemptsMade = failure.attemptNumber;
    existing.lastError = failure.errorMessage;
    existing.lastErrorCode = failure.errorCode;
    existing.failedAt = now;
    existing.updatedAt = now;
    existing.attemptLogs.push({
      attemptNumber: failure.attemptNumber,
      startedAt: existing.startedAt ?? now,
      finishedAt: now,
      durationMs: failure.durationMs,
      status: 'FAILED',
      errorMessage: failure.errorMessage,
      errorCode: failure.errorCode,
      retryable: failure.retryable,
    });
    return existing;
  }
  public async requeueForRetry() {
    return null;
  }
  public async markCancelledInWorkspace() {
    return null;
  }
  public async markDeadLettered(workspaceId: string, jobId: string) {
    const existing = await this.findByIdInWorkspace(workspaceId, jobId);
    if (!existing) return null;
    existing.status = JobStatus.DEAD_LETTER;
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
    for (const j of this.jobs) {
      if (j.workspaceId !== workspaceId || j.isDeleted) continue;
      total += 1;
      byStatus[j.status] += 1;
      byQueue[j.queueName].total += 1;
      byQueue[j.queueName].byStatus[j.status] += 1;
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
  public async upsertEntry(data: CreateDeadLetterRecord) {
    const doc = new DeadLetterModel({
      ...data,
      status: 'PENDING_REVIEW',
      alertDispatched: false,
      deadLetteredAt: data.deadLetteredAt ?? new Date(),
      isDeleted: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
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
    const active = this.entries.filter((e) => e.workspaceId === workspaceId && !e.isDeleted);
    return {
      pendingReview: active.filter((e) => e.status === 'PENDING_REVIEW').length,
      replayed: active.filter((e) => e.status === 'REPLAYED').length,
      discarded: active.filter((e) => e.status === 'DISCARDED').length,
      total: active.length,
    };
  }
  public async markAlertDispatched() {}
  public async markReplayed() {
    return null;
  }
  public async markDiscarded() {
    return null;
  }
}

class InMemoryScheduledTaskRepository implements IScheduledTaskRepository {
  public tasks: IScheduledTaskDocument[] = [];
  public async createTask(data: CreateScheduledTaskRecord) {
    const doc = new ScheduledTaskModel({ ...data, isDeleted: false });
    this.tasks.push(doc);
    return doc;
  }
  public async findByIdInWorkspace() {
    return null;
  }
  public async findByNameInWorkspace() {
    return null;
  }
  public async listByWorkspace(
    _w: string,
    _q?: Partial<ListScheduledTasksQueryInput>,
  ): Promise<PaginatedResult<IScheduledTaskDocument>> {
    return { data: [], total: 0, page: 1, limit: 20, totalPages: 1 };
  }
  public async countEnabledSummaryInWorkspace(workspaceId: string): Promise<ScheduleEnabledSummary> {
    const active = this.tasks.filter((t) => t.workspaceId === workspaceId && !t.isDeleted);
    const enabled = active.filter((t) => t.enabled).length;
    return { enabled, disabled: active.length - enabled, total: active.length };
  }
  public async updateTaskInWorkspace(_w: string, _id: string, _p: UpdateScheduledTaskPatch) {
    return null;
  }
  public async findDueTasks() {
    return [];
  }
  public async recordExecution(_s: string, _e: RecordScheduleExecutionInput) {
    return null;
  }
  public async softDeleteInWorkspace() {
    return null;
  }
}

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

describe('Phase 48: API queue observability & Prometheus metrics', () => {
  let app: express.Express;
  let nowMs: number;
  let jobRepo: InMemoryJobRepository;
  let dlqRepo: InMemoryDeadLetterRepository;
  let scheduleRepo: InMemoryScheduledTaskRepository;
  let workspaceRepo: InMemoryWorkspaceRepository;
  let lifecycle: JobLifecycleService;
  let dlqService: DeadLetterService;
  let workspaceId: string;
  let otherWorkspaceId: string;
  let viewerToken: string;
  let outsiderToken: string;

  beforeEach(async () => {
    nowMs = Date.parse('2026-12-02T12:00:00.000Z');
    jobRepo = new InMemoryJobRepository();
    dlqRepo = new InMemoryDeadLetterRepository();
    scheduleRepo = new InMemoryScheduledTaskRepository();
    workspaceRepo = new InMemoryWorkspaceRepository();

    const audit = new AuditService(new InMemoryAuditLogRepository());
    const realtime = new RealtimeService({ bus: new InMemoryRealtimeBus() });
    lifecycle = new JobLifecycleService({
      jobRepo,
      audit,
      realtime,
      nowProvider: () => new Date(nowMs),
    });
    const alerts = new AlertDispatcherService({ channels: [new LogAlertChannel()] });
    dlqService = new DeadLetterService({
      dlqRepo,
      jobRepo,
      lifecycle,
      alerts,
      audit,
      realtime,
      nowProvider: () => new Date(nowMs),
    });
    const scheduler = new SchedulerService({
      scheduleRepo,
      jobLifecycle: lifecycle,
      idempotency: new IdempotencyService(new InMemoryIdempotencyStore()),
      audit,
      realtime,
      nowProvider: () => new Date(nowMs),
    });
    const dashboard = new JobDashboardService({
      jobRepo,
      dlqRepo,
      scheduleRepo,
      realtime,
      nowProvider: () => new Date(nowMs),
    });

    const defaultQuotaConfig = {
      dailyQuotaLimit: 10000,
      reservedUploadQuota: 6000,
      circuitBreakerPercent: 85,
    };
    const ws1 = await workspaceRepo.createWorkspace({
      name: 'Obs Studio',
      slug: 'obs-studio',
      ownerId: 'user-viewer',
      tier: SubscriptionTier.PRO,
      members: [{ userId: 'user-viewer', role: UserRole.VIEWER, joinedAt: new Date(nowMs) }],
      quotaConfig: defaultQuotaConfig,
    });
    workspaceId = String(ws1._id);

    const ws2 = await workspaceRepo.createWorkspace({
      name: 'Other Studio',
      slug: 'other-studio',
      ownerId: 'user-outsider',
      tier: SubscriptionTier.STARTER,
      members: [{ userId: 'user-outsider', role: UserRole.OWNER, joinedAt: new Date(nowMs) }],
      quotaConfig: defaultQuotaConfig,
    });
    otherWorkspaceId = String(ws2._id);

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
      realtime,
    });
    const guard = createRequireWorkspaceMember(workspaceRepo);

    app = express();
    app.use(requestIdMiddleware);
    app.use(express.json());
    app.use('/api/v1/jobs', createJobsRouter(controller, guard));
    app.use(errorMiddleware);
  });

  it('computes queue wait/execution latencies, top error codes, stale active jobs, and alerts in /api/v1/jobs/observability', async () => {
    // 1. Healthy completed upload job (wait 500ms, exec 1200ms)
    const uploadJob = await lifecycle.createTrackedJob({
      workspaceId,
      queueName: QueueName.VIDEO_UPLOAD,
      jobName: 'video.upload',
      payload: { videoId: 'v-1' },
    });
    nowMs += 500;
    await lifecycle.markActive(String(uploadJob['id']), 1);
    nowMs += 1200;
    await lifecycle.markCompleted(String(uploadJob['id']), { ok: true }, 1200);

    // 2. Stale active sync job started 20 minutes ago
    const staleJob = await lifecycle.createTrackedJob({
      workspaceId,
      queueName: QueueName.CHANNEL_SYNC,
      jobName: 'channel.sync_all',
      payload: {},
    });
    await lifecycle.markActive(String(staleJob['id']), 1);

    // Advance clock 20 minutes
    nowMs += 20 * 60_000;

    // 3. Dead-lettered failure job + top error ranking
    const failJob = await lifecycle.createTrackedJob({
      workspaceId,
      queueName: QueueName.VIDEO_PUBLISH,
      jobName: 'video.publish',
      payload: { videoId: 'v-fail' },
    });
    await lifecycle.handleAttemptFailure(
      workspaceId,
      String(failJob['id']),
      Object.assign(new Error('Token revoked'), {
        code: 'OAUTH_TOKEN_REVOKED',
        retryable: false,
      }),
      1,
      250,
    );
    await dlqService.archiveFailedJob(jobRepo.jobs[2]!, {
      errorMessage: 'Token revoked',
      errorCode: 'OAUTH_TOKEN_REVOKED',
      retryable: false,
      attemptsMade: 1,
    });

    // Other workspace job must remain isolated
    await lifecycle.createTrackedJob({
      workspaceId: otherWorkspaceId,
      queueName: QueueName.AI_GENERATION,
      jobName: 'ai.script',
      payload: {},
    });

    const obsRes = await request(app)
      .get('/api/v1/jobs/observability?staleMinutes=15')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);

    expect(obsRes.status).toBe(200);
    const obs = obsRes.body.data.observability;
    expect(obs.status).toBe('critical');
    expect(obs.totals.totalJobs).toBe(3);
    expect(obs.totals.completed).toBe(1);
    expect(obs.totals.active).toBe(1);
    expect(obs.totals.deadLetter).toBe(1);
    expect(obs.totals.avgExecutionMs).toBe(725); // (1200 + 250) / 2
    expect(obs.staleActiveJobs).toHaveLength(1);
    expect(obs.staleActiveJobs[0].id).toBe(String(staleJob['id']));
    expect(obs.topErrorCodes[0]).toMatchObject({
      errorCode: 'OAUTH_TOKEN_REVOKED',
      count: 1,
    });
    expect(obs.alerts.map((a: { code: string }) => a.code)).toEqual(
      expect.arrayContaining(['STALE_ACTIVE_JOBS', 'DLQ_PENDING_REVIEW']),
    );

    const uploadMetric = obs.queues.find(
      (q: { queueName: QueueName }) => q.queueName === QueueName.VIDEO_UPLOAD,
    );
    expect(uploadMetric.avgQueueWaitMs).toBe(500);
    expect(uploadMetric.avgExecutionMs).toBe(1200);
    expect(uploadMetric.successRatePercent).toBe(100);
  });

  it('exposes workspace-scoped Prometheus metrics at /api/v1/jobs/metrics and enforces tenant isolation', async () => {
    await lifecycle.createTrackedJob({
      workspaceId,
      queueName: QueueName.ANALYTICS_INGEST,
      jobName: 'analytics.daily_ingest',
      payload: {},
    });

    const metricsRes = await request(app)
      .get('/api/v1/jobs/metrics')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);

    expect(metricsRes.status).toBe(200);
    expect(metricsRes.headers['content-type']).toContain('text/plain');
    expect(metricsRes.text).toContain('# TYPE yt_studio_jobs_total gauge');
    expect(metricsRes.text).toContain(
      `yt_studio_jobs_total{workspace_id="${workspaceId}",queue="yt-analytics-ingest",status="QUEUED"} 1`,
    );
    expect(metricsRes.text).toContain(
      `yt_studio_realtime_sse_connections{workspace_id="${workspaceId}"} 0`,
    );

    const forbidden = await request(app)
      .get('/api/v1/jobs/metrics')
      .set('Authorization', `Bearer ${outsiderToken}`)
      .set('x-workspace-id', workspaceId);
    expect(forbidden.status).toBe(403);
  });
});
