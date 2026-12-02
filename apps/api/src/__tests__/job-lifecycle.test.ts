import { describe, it, expect, beforeEach } from 'vitest';
import {
  AuditAction,
  AuditTarget,
  BackoffStrategy,
  JobStatus,
  QueueName,
  classifyJobError,
  computeJobBackoffDelayMs,
  type ListJobsQueryInput,
} from '@yt-studio/shared';
import { BadRequestError } from '../errors/app-error.js';
import {
  BackgroundJobModel,
  type IBackgroundJobDocument,
} from '../models/job.model.js';
import {
  computeObservabilityDetailsFromDocs,
  createEmptyJobStatusCounts,
  type CreateBackgroundJobRecord,
  type IJobRepository,
  type RecordJobAttemptFailureInput,
} from '../repositories/job.repository.js';
import { type PaginatedResult } from '../repositories/base.repository.js';
import { AuditLogModel, type IAuditLogDocument } from '../models/audit-log.model.js';
import {
  type AuditLogPage,
  type CreateAuditLogRecord,
  type IAuditLogRepository,
} from '../repositories/audit-log.repository.js';
import { AuditService } from '../services/audit.service.js';
import { JobLifecycleService } from '../services/job-lifecycle.service.js';

class InMemoryJobRepository implements IJobRepository {
  public jobs: IBackgroundJobDocument[] = [];

  public async createJob(
    data: CreateBackgroundJobRecord,
  ): Promise<IBackgroundJobDocument> {
    const doc = new BackgroundJobModel({
      workspaceId: data.workspaceId,
      channelId: data.channelId,
      queueName: data.queueName,
      jobName: data.jobName,
      bullJobId: data.bullJobId,
      idempotencyKey: data.idempotencyKey,
      status: JobStatus.QUEUED,
      progressPercent: 0,
      payload: data.payload,
      retryPolicy: data.retryPolicy,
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

  public async findByIdInWorkspace(
    workspaceId: string,
    jobId: string,
  ): Promise<IBackgroundJobDocument | null> {
    return (
      this.jobs.find(
        (j) => String(j._id) === jobId && j.workspaceId === workspaceId && !j.isDeleted,
      ) ?? null
    );
  }

  public async findByIdempotencyKey(
    workspaceId: string,
    idempotencyKey: string,
  ): Promise<IBackgroundJobDocument | null> {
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
    const filtered = this.jobs.filter((j) => {
      if (j.workspaceId !== workspaceId || j.isDeleted) return false;
      if (query.queueName && j.queueName !== query.queueName) return false;
      if (query.status && j.status !== query.status) return false;
      if (query.channelId && j.channelId !== query.channelId) return false;
      return true;
    });

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const total = filtered.length;
    const start = (page - 1) * limit;
    return {
      data: filtered.slice(start, start + limit),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  public async markActive(
    jobId: string,
    attemptNumber: number,
    now: Date = new Date(),
  ): Promise<IBackgroundJobDocument | null> {
    const existing = this.jobs.find((j) => String(j._id) === jobId && !j.isDeleted);
    if (!existing) return null;
    existing.status = JobStatus.ACTIVE;
    existing.attemptsMade = Math.max(existing.attemptsMade, attemptNumber);
    existing.startedAt = existing.startedAt ?? now;
    existing.nextRetryAt = undefined;
    existing.updatedAt = now;
    return existing;
  }

  public async updateProgress(
    jobId: string,
    progressPercent: number,
    progressMessage?: string,
  ): Promise<IBackgroundJobDocument | null> {
    const existing = this.jobs.find((j) => String(j._id) === jobId && !j.isDeleted);
    if (!existing) return null;
    existing.progressPercent = Math.max(0, Math.min(100, Math.round(progressPercent)));
    if (progressMessage !== undefined) existing.progressMessage = progressMessage;
    existing.updatedAt = new Date();
    return existing;
  }

  public async markCompleted(
    jobId: string,
    result?: Record<string, unknown>,
    durationMs = 0,
    now: Date = new Date(),
  ): Promise<IBackgroundJobDocument | null> {
    const existing = this.jobs.find((j) => String(j._id) === jobId && !j.isDeleted);
    if (!existing) return null;
    existing.status = JobStatus.COMPLETED;
    existing.progressPercent = 100;
    existing.result = result;
    existing.completedAt = now;
    existing.nextRetryAt = undefined;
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
  ): Promise<IBackgroundJobDocument | null> {
    const existing = this.jobs.find((j) => String(j._id) === jobId && !j.isDeleted);
    if (!existing) return null;
    existing.attemptsMade = Math.max(existing.attemptsMade, failure.attemptNumber);
    existing.status = failure.nextStatus;
    existing.lastError = failure.errorMessage;
    existing.lastErrorCode = failure.errorCode;
    existing.nextRetryAt =
      failure.nextStatus === JobStatus.RETRYING ? failure.nextRetryAt : undefined;
    if (failure.nextStatus === JobStatus.FAILED || failure.nextStatus === JobStatus.DEAD_LETTER) {
      existing.failedAt = now;
    }
    existing.attemptLogs.push({
      attemptNumber: failure.attemptNumber,
      startedAt: existing.startedAt ?? now,
      finishedAt: now,
      durationMs: failure.durationMs,
      status: 'FAILED',
      errorMessage: failure.errorMessage,
      errorCode: failure.errorCode,
      retryable: failure.retryable,
      scheduledRetryAt:
        failure.nextStatus === JobStatus.RETRYING ? failure.nextRetryAt : undefined,
    });
    return existing;
  }

  public async requeueForRetry(
    workspaceId: string,
    jobId: string,
    now: Date = new Date(),
  ): Promise<IBackgroundJobDocument | null> {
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
  ): Promise<IBackgroundJobDocument | null> {
    const existing = await this.findByIdInWorkspace(workspaceId, jobId);
    if (!existing) return null;
    existing.status = JobStatus.CANCELLED;
    existing.nextRetryAt = undefined;
    existing.failedAt = now;
    if (reason) existing.progressMessage = `Cancelled: ${reason}`;
    return existing;
  }

  public async markDeadLettered(
    workspaceId: string,
    jobId: string,
    now: Date = new Date(),
  ): Promise<IBackgroundJobDocument | null> {
    const existing = await this.findByIdInWorkspace(workspaceId, jobId);
    if (!existing) return null;
    existing.status = JobStatus.DEAD_LETTER;
    existing.nextRetryAt = undefined;
    existing.failedAt = existing.failedAt ?? now;
    return existing;
  }

  public async findRetryDueJobs(
    asOf: Date,
    queueName?: QueueName,
  ): Promise<IBackgroundJobDocument[]> {
    return this.jobs
      .filter(
        (j) =>
          j.status === JobStatus.RETRYING &&
          !j.isDeleted &&
          (!queueName || j.queueName === queueName) &&
          j.nextRetryAt !== undefined &&
          j.nextRetryAt.getTime() <= asOf.getTime(),
      )
      .sort((a, b) => (a.nextRetryAt?.getTime() ?? 0) - (b.nextRetryAt?.getTime() ?? 0));
  }

  public async getWorkspaceJobMetrics() {
    return {
      total: 0,
      byStatus: createEmptyJobStatusCounts(),
      byQueue: Object.values(QueueName).reduce(
        (acc, q) => {
          acc[q] = { total: 0, byStatus: createEmptyJobStatusCounts() };
          return acc;
        },
        {} as Record<QueueName, { total: number; byStatus: ReturnType<typeof createEmptyJobStatusCounts> }>,
      ),
    };
  }

  public async getWorkspaceObservabilityDetails(
    workspaceId: string,
    staleBefore: Date,
    now: Date = new Date(),
  ) {
    return computeObservabilityDetailsFromDocs(this.jobs, workspaceId, staleBefore, now);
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

describe('Phase 42: Job schema, status tracking, retries', () => {
  let jobRepo: InMemoryJobRepository;
  let auditRepo: InMemoryAuditLogRepository;
  let now: Date;

  beforeEach(() => {
    jobRepo = new InMemoryJobRepository();
    auditRepo = new InMemoryAuditLogRepository();
    now = new Date('2026-12-01T19:00:00.000Z');
  });

  it('computes exponential and fixed backoff delays and classifies retryable vs deterministic errors', () => {
    const expDelay1 = computeJobBackoffDelayMs(
      1,
      {
        backoffStrategy: BackoffStrategy.EXPONENTIAL,
        baseDelayMs: 2000,
        maxDelayMs: 10000,
        jitter: false,
      },
    );
    const expDelay3 = computeJobBackoffDelayMs(
      3,
      {
        backoffStrategy: BackoffStrategy.EXPONENTIAL,
        baseDelayMs: 2000,
        maxDelayMs: 10000,
        jitter: false,
      },
    );
    const cappedDelay = computeJobBackoffDelayMs(
      5,
      {
        backoffStrategy: BackoffStrategy.EXPONENTIAL,
        baseDelayMs: 2000,
        maxDelayMs: 10000,
        jitter: false,
      },
    );

    expect(expDelay1).toBe(2000);
    expect(expDelay3).toBe(8000);
    expect(cappedDelay).toBe(10000);

    const fixed = computeJobBackoffDelayMs(
      4,
      {
        backoffStrategy: BackoffStrategy.FIXED,
        baseDelayMs: 1500,
        maxDelayMs: 10000,
        jitter: true,
      },
      () => 0,
    );
    expect(fixed).toBe(750);

    expect(classifyJobError(new BadRequestError('Invalid video title')).retryable).toBe(false);
    expect(classifyJobError(new Error('ETIMEDOUT socket hangup')).retryable).toBe(true);
  });

  it('tracks full job lifecycle, schedules RETRYING due times, fails terminal jobs, and allows manual retry', async () => {
    const service = new JobLifecycleService({
      jobRepo,
      audit: new AuditService(auditRepo),
      nowProvider: () => now,
      randomFn: () => 1,
    });

    const created = await service.createTrackedJob(
      {
        workspaceId: 'ws-1',
        channelId: 'ch-1',
        queueName: QueueName.VIDEO_UPLOAD,
        jobName: 'video.upload',
        payload: { videoId: 'vid-1' },
        retryPolicy: {
          maxAttempts: 2,
          backoffStrategy: BackoffStrategy.EXPONENTIAL,
          baseDelayMs: 5000,
          jitter: false,
        },
      },
      'bull-100',
    );
    const jobId = created['id'] as string;
    expect(created['status']).toBe(JobStatus.QUEUED);

    await service.markActive(jobId, 1);
    const prog = await service.reportProgress(jobId, 50, 'Uploading 256 KiB chunk 2');
    expect(prog['progressPercent']).toBe(50);

    // Attempt 1 fails with transient error -> RETRYING with 5000ms backoff
    const retryRes = await service.handleAttemptFailure(
      'ws-1',
      jobId,
      new Error('503 Upstream busy'),
      1,
      250,
    );
    expect(retryRes.willRetry).toBe(true);
    expect(retryRes.delayMs).toBe(5000);
    expect(retryRes.job['status']).toBe(JobStatus.RETRYING);

    // Before nextRetryAt: 0 due jobs
    expect(await service.findRetryDueJobs()).toHaveLength(0);

    // Advance 5 seconds: job becomes due for retry
    now = new Date(now.getTime() + 5000);
    const dueJobs = await service.findRetryDueJobs(QueueName.VIDEO_UPLOAD);
    expect(dueJobs).toHaveLength(1);
    expect(dueJobs[0]?.['id']).toBe(jobId);

    // Attempt 2 fails -> maxAttempts (2) exhausted -> terminal FAILED + audit event
    await service.markActive(jobId, 2);
    const terminalRes = await service.handleAttemptFailure(
      'ws-1',
      jobId,
      new Error('503 Still busy'),
      2,
      300,
    );
    expect(terminalRes.willRetry).toBe(false);
    expect(terminalRes.job['status']).toBe(JobStatus.FAILED);

    const terminalAudit = auditRepo.entries.find(
      (e) =>
        e.targetType === AuditTarget.WORKFLOW &&
        e.action === AuditAction.UPDATE &&
        e.metadata?.['event'] === 'JOB_FAILED_TERMINAL',
    );
    expect(terminalAudit).toBeDefined();

    // Operator requests manual retry -> transitions FAILED back to QUEUED with bumped maxAttempts
    const requeued = await service.requestManualRetry('ws-1', jobId, {
      actorUserId: 'usr-admin',
    });
    expect(requeued['status']).toBe(JobStatus.QUEUED);
    expect(
      (requeued['retryPolicy'] as Record<string, unknown>)['maxAttempts'],
    ).toBe(3);

    // Attempt 3 succeeds
    await service.markActive(jobId, 3);
    const completed = await service.markCompleted(jobId, { youtubeVideoId: 'ytOK_00001' }, 420);
    expect(completed['status']).toBe(JobStatus.COMPLETED);
    expect(completed['progressPercent']).toBe(100);
    expect((completed['attemptLogs'] as unknown[])).toHaveLength(3);
  });

  it('rejects retries immediately when non-retryable validation error occurs and isolates workspace listings', async () => {
    const service = new JobLifecycleService({
      jobRepo,
      audit: new AuditService(auditRepo),
      nowProvider: () => now,
    });

    const created = await service.createTrackedJob({
      workspaceId: 'ws-a',
      queueName: QueueName.VIDEO_PUBLISH,
      jobName: 'video.publish',
      payload: { videoId: 'vid-bad' },
    });
    const jobId = created['id'] as string;

    await service.markActive(jobId, 1);
    const outcome = await service.handleAttemptFailure(
      'ws-a',
      jobId,
      new BadRequestError('Invalid publishAt timestamp'),
      1,
    );

    expect(outcome.willRetry).toBe(false);
    expect(outcome.job['status']).toBe(JobStatus.FAILED);

    const wsAList = await service.listWorkspaceJobs('ws-a');
    const wsBList = await service.listWorkspaceJobs('ws-b');
    expect(wsAList.jobs).toHaveLength(1);
    expect(wsBList.jobs).toHaveLength(0);
  });
});
