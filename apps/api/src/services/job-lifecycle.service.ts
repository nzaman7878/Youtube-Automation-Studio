import {
  AuditAction,
  AuditTarget,
  JobStatus,
  QueueName,
  RealtimeEventType,
  classifyJobError,
  computeJobBackoffDelayMs,
  resolveDefaultRetryPolicy,
  type CreateBackgroundJobInput,
  type ListJobsQueryInput,
} from '@yt-studio/shared';
import { ConflictError, NotFoundError } from '../errors/app-error.js';
import { type IBackgroundJobDocument } from '../models/job.model.js';
import { jobRepository, type IJobRepository } from '../repositories/job.repository.js';
import { auditService, type IAuditService } from './audit.service.js';
import { computePayloadFingerprint } from './idempotency.service.js';
import { realtimeService, type RealtimeService } from './realtime.service.js';
import { type WorkspaceAuditContext } from './workspace.service.js';

export type SerializedJob = Record<string, unknown>;

export interface JobFailureTransitionResult {
  job: SerializedJob;
  willRetry: boolean;
  delayMs?: number;
  nextRetryAt?: Date;
}

function serializeJob(doc: IBackgroundJobDocument): SerializedJob {
  return (typeof doc.toJSON === 'function' ? doc.toJSON() : doc) as SerializedJob;
}

export class JobLifecycleService {
  private readonly jobs: IJobRepository;
  private readonly audit: IAuditService;
  private readonly realtime: RealtimeService;
  private readonly nowProvider: () => Date;
  private readonly randomFn: () => number;

  constructor(deps?: {
    jobRepo?: IJobRepository;
    audit?: IAuditService;
    realtime?: RealtimeService;
    nowProvider?: () => Date;
    randomFn?: () => number;
  }) {
    this.jobs = deps?.jobRepo ?? jobRepository;
    this.audit = deps?.audit ?? auditService;
    this.realtime = deps?.realtime ?? realtimeService;
    this.nowProvider = deps?.nowProvider ?? (() => new Date());
    this.randomFn = deps?.randomFn ?? Math.random;
  }

  public async createTrackedJob(
    input: CreateBackgroundJobInput,
    bullJobId?: string,
    auditContext?: WorkspaceAuditContext,
  ): Promise<SerializedJob> {
    if (input.idempotencyKey) {
      const existing = await this.jobs.findByIdempotencyKey(
        input.workspaceId,
        input.idempotencyKey,
      );
      if (existing) {
        const incomingHash = computePayloadFingerprint(input.payload ?? {});
        const existingHash = computePayloadFingerprint(existing.payload ?? {});
        if (
          incomingHash !== existingHash ||
          existing.queueName !== input.queueName ||
          existing.jobName !== input.jobName
        ) {
          throw new ConflictError(
            `Idempotency key '${input.idempotencyKey}' conflicts with an existing job payload`,
          );
        }
        return {
          ...serializeJob(existing),
          deduplicated: true,
        };
      }
    }

    const retryPolicy = resolveDefaultRetryPolicy(input.queueName, input.retryPolicy);
    const created = await this.jobs.createJob({
      workspaceId: input.workspaceId,
      channelId: input.channelId,
      queueName: input.queueName,
      jobName: input.jobName,
      bullJobId,
      idempotencyKey: input.idempotencyKey,
      payload: input.payload ?? {},
      retryPolicy,
      queuedAt: this.nowProvider(),
    });

    await this.audit.recordSafe({
      workspaceId: input.workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.CREATE,
      targetType: AuditTarget.WORKFLOW,
      targetId: String(created._id),
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      newState: {
        queueName: created.queueName,
        jobName: created.jobName,
        status: created.status,
        maxAttempts: retryPolicy.maxAttempts,
      },
      metadata: { event: 'JOB_QUEUED' },
    });

    await this.realtime.emitSafe({
      type: RealtimeEventType.JOB_QUEUED,
      workspaceId: input.workspaceId,
      jobId: String(created._id),
      queueName: created.queueName,
      channelId: created.channelId,
      data: {
        jobName: created.jobName,
        status: created.status,
        progressPercent: created.progressPercent,
      },
    });

    return serializeJob(created);
  }

  public async markActive(jobId: string, attemptNumber: number): Promise<SerializedJob> {
    const updated = await this.jobs.markActive(jobId, attemptNumber, this.nowProvider());
    if (!updated) {
      throw new NotFoundError('Background job not found');
    }
    await this.realtime.emitSafe({
      type: RealtimeEventType.JOB_ACTIVE,
      workspaceId: updated.workspaceId,
      jobId: String(updated._id),
      queueName: updated.queueName,
      channelId: updated.channelId,
      data: {
        jobName: updated.jobName,
        status: updated.status,
        attemptsMade: updated.attemptsMade,
      },
    });
    return serializeJob(updated);
  }

  public async reportProgress(
    jobId: string,
    progressPercent: number,
    message?: string,
  ): Promise<SerializedJob> {
    const updated = await this.jobs.updateProgress(jobId, progressPercent, message);
    if (!updated) {
      throw new NotFoundError('Background job not found');
    }
    await this.realtime.emitSafe({
      type: RealtimeEventType.JOB_PROGRESS,
      workspaceId: updated.workspaceId,
      jobId: String(updated._id),
      queueName: updated.queueName,
      channelId: updated.channelId,
      data: {
        jobName: updated.jobName,
        status: updated.status,
        progressPercent: updated.progressPercent,
        progressMessage: updated.progressMessage,
      },
    });
    return serializeJob(updated);
  }

  public async markCompleted(
    jobId: string,
    result?: Record<string, unknown>,
    durationMs?: number,
  ): Promise<SerializedJob> {
    const updated = await this.jobs.markCompleted(
      jobId,
      result,
      durationMs,
      this.nowProvider(),
    );
    if (!updated) {
      throw new NotFoundError('Background job not found');
    }
    await this.realtime.emitSafe({
      type: RealtimeEventType.JOB_COMPLETED,
      workspaceId: updated.workspaceId,
      jobId: String(updated._id),
      queueName: updated.queueName,
      channelId: updated.channelId,
      data: {
        jobName: updated.jobName,
        status: updated.status,
        progressPercent: updated.progressPercent,
        result: updated.result,
      },
    });
    return serializeJob(updated);
  }

  public async handleAttemptFailure(
    workspaceId: string,
    jobId: string,
    error: unknown,
    attemptNumber: number,
    durationMs?: number,
  ): Promise<JobFailureTransitionResult> {
    const existing = await this.jobs.findByIdInWorkspace(workspaceId, jobId);
    if (!existing) {
      throw new NotFoundError('Background job not found in workspace');
    }

    const classified = classifyJobError(error);
    const hasRemainingAttempts = attemptNumber < existing.retryPolicy.maxAttempts;
    const willRetry = classified.retryable && hasRemainingAttempts;

    const now = this.nowProvider();
    let delayMs: number | undefined;
    let nextRetryAt: Date | undefined;

    if (willRetry) {
      delayMs = computeJobBackoffDelayMs(
        attemptNumber,
        existing.retryPolicy,
        this.randomFn,
      );
      nextRetryAt = new Date(now.getTime() + delayMs);
    }

    const nextStatus: JobStatus.RETRYING | JobStatus.FAILED = willRetry
      ? JobStatus.RETRYING
      : JobStatus.FAILED;

    const updated = await this.jobs.recordAttemptFailure(
      jobId,
      {
        attemptNumber,
        errorMessage: classified.message,
        errorCode: classified.code,
        retryable: classified.retryable,
        nextStatus,
        nextRetryAt,
        durationMs,
      },
      now,
    );

    if (nextStatus === JobStatus.FAILED) {
      await this.audit.recordSafe({
        workspaceId,
        action: AuditAction.UPDATE,
        targetType: AuditTarget.WORKFLOW,
        targetId: jobId,
        newState: {
          status: JobStatus.FAILED,
          attemptsMade: attemptNumber,
          errorCode: classified.code,
        },
        metadata: {
          event: 'JOB_FAILED_TERMINAL',
          retryable: classified.retryable,
        },
      });
    }

    const activeDoc = updated ?? existing;
    await this.realtime.emitSafe({
      type: willRetry ? RealtimeEventType.JOB_RETRYING : RealtimeEventType.JOB_FAILED,
      workspaceId,
      jobId,
      queueName: activeDoc.queueName,
      channelId: activeDoc.channelId,
      data: {
        jobName: activeDoc.jobName,
        status: nextStatus,
        attemptsMade: attemptNumber,
        errorCode: classified.code,
        errorMessage: classified.message,
        retryable: classified.retryable,
        ...(nextRetryAt ? { nextRetryAt: nextRetryAt.toISOString(), delayMs } : {}),
      },
    });

    return {
      job: serializeJob(activeDoc),
      willRetry,
      delayMs,
      nextRetryAt,
    };
  }

  public async getJob(workspaceId: string, jobId: string): Promise<SerializedJob> {
    const existing = await this.jobs.findByIdInWorkspace(workspaceId, jobId);
    if (!existing) {
      throw new NotFoundError('Background job not found in workspace');
    }
    return serializeJob(existing);
  }

  public async cancelJob(
    workspaceId: string,
    jobId: string,
    reason?: string,
    auditContext?: WorkspaceAuditContext,
  ): Promise<SerializedJob> {
    const existing = await this.jobs.findByIdInWorkspace(workspaceId, jobId);
    if (!existing) {
      throw new NotFoundError('Background job not found in workspace');
    }
    if (existing.status !== JobStatus.QUEUED && existing.status !== JobStatus.RETRYING) {
      throw new ConflictError(
        `Only queued or retrying jobs can be cancelled (current status: '${existing.status}')`,
      );
    }

    const updated = await this.jobs.markCancelledInWorkspace(
      workspaceId,
      jobId,
      reason,
      this.nowProvider(),
    );
    if (!updated) {
      throw new NotFoundError('Background job not found in workspace');
    }

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.UPDATE,
      targetType: AuditTarget.WORKFLOW,
      targetId: jobId,
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      previousState: { status: existing.status },
      newState: { status: updated.status },
      metadata: { event: 'JOB_CANCELLED', reason },
    });

    await this.realtime.emitSafe({
      type: RealtimeEventType.JOB_CANCELLED,
      workspaceId,
      jobId,
      queueName: updated.queueName,
      channelId: updated.channelId,
      data: {
        jobName: updated.jobName,
        status: updated.status,
        reason,
      },
    });

    return serializeJob(updated);
  }

  public async requestManualRetry(
    workspaceId: string,
    jobId: string,
    auditContext?: WorkspaceAuditContext,
  ): Promise<SerializedJob> {
    const existing = await this.jobs.findByIdInWorkspace(workspaceId, jobId);
    if (!existing) {
      throw new NotFoundError('Background job not found in workspace');
    }
    if (existing.status === JobStatus.ACTIVE || existing.status === JobStatus.QUEUED) {
      throw new ConflictError(`Cannot manually retry job currently in '${existing.status}' state`);
    }

    const updated = await this.jobs.requeueForRetry(workspaceId, jobId, this.nowProvider());
    if (!updated) {
      throw new NotFoundError('Background job not found in workspace');
    }

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.UPDATE,
      targetType: AuditTarget.WORKFLOW,
      targetId: jobId,
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      previousState: { status: existing.status, attemptsMade: existing.attemptsMade },
      newState: {
        status: updated.status,
        maxAttempts: updated.retryPolicy.maxAttempts,
      },
      metadata: { event: 'JOB_MANUAL_RETRY_REQUESTED' },
    });

    await this.realtime.emitSafe({
      type: RealtimeEventType.JOB_QUEUED,
      workspaceId,
      jobId,
      queueName: updated.queueName,
      channelId: updated.channelId,
      data: {
        jobName: updated.jobName,
        status: updated.status,
        manualRetry: true,
        progressPercent: updated.progressPercent,
      },
    });

    return serializeJob(updated);
  }

  public async listWorkspaceJobs(
    workspaceId: string,
    query: Partial<ListJobsQueryInput> = {},
  ): Promise<{
    jobs: SerializedJob[];
    pagination: { total: number; page: number; limit: number; totalPages: number };
  }> {
    const page = await this.jobs.listByWorkspace(workspaceId, query);
    return {
      jobs: page.data.map(serializeJob),
      pagination: {
        total: page.total,
        page: page.page,
        limit: page.limit,
        totalPages: page.totalPages,
      },
    };
  }

  public async findRetryDueJobs(queueName?: QueueName): Promise<SerializedJob[]> {
    const docs = await this.jobs.findRetryDueJobs(this.nowProvider(), queueName);
    return docs.map(serializeJob);
  }
}

export const jobLifecycleService = new JobLifecycleService();
