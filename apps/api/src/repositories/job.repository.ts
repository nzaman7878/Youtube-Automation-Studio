import { type QueryFilter } from 'mongoose';
import {
  JobStatus,
  QueueName,
  type JobRetryPolicy,
  type JobStatusCounts,
  type ListJobsQueryInput,
} from '@yt-studio/shared';
import { BaseRepository, type PaginatedResult } from './base.repository.js';
import {
  BackgroundJobModel,
  type IBackgroundJobDocument,
} from '../models/job.model.js';

export interface CreateBackgroundJobRecord {
  workspaceId: string;
  channelId?: string;
  queueName: QueueName;
  jobName: string;
  bullJobId?: string;
  idempotencyKey?: string;
  payload: Record<string, unknown>;
  retryPolicy: JobRetryPolicy;
  queuedAt?: Date;
}

export interface RecordJobAttemptFailureInput {
  attemptNumber: number;
  errorMessage: string;
  errorCode: string;
  retryable: boolean;
  nextStatus: JobStatus.RETRYING | JobStatus.FAILED | JobStatus.DEAD_LETTER;
  nextRetryAt?: Date;
  durationMs?: number;
}

export interface WorkspaceJobMetricsResult {
  total: number;
  byStatus: JobStatusCounts;
  byQueue: Record<QueueName, { total: number; byStatus: JobStatusCounts }>;
}

export function createEmptyJobStatusCounts(): JobStatusCounts {
  return {
    [JobStatus.QUEUED]: 0,
    [JobStatus.ACTIVE]: 0,
    [JobStatus.COMPLETED]: 0,
    [JobStatus.FAILED]: 0,
    [JobStatus.RETRYING]: 0,
    [JobStatus.DEAD_LETTER]: 0,
    [JobStatus.CANCELLED]: 0,
  };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export interface IJobRepository {
  createJob(data: CreateBackgroundJobRecord): Promise<IBackgroundJobDocument>;
  findByIdInWorkspace(
    workspaceId: string,
    jobId: string,
  ): Promise<IBackgroundJobDocument | null>;
  findByIdempotencyKey(
    workspaceId: string,
    idempotencyKey: string,
  ): Promise<IBackgroundJobDocument | null>;
  listByWorkspace(
    workspaceId: string,
    query?: Partial<ListJobsQueryInput>,
  ): Promise<PaginatedResult<IBackgroundJobDocument>>;
  markActive(
    jobId: string,
    attemptNumber: number,
    now?: Date,
  ): Promise<IBackgroundJobDocument | null>;
  updateProgress(
    jobId: string,
    progressPercent: number,
    progressMessage?: string,
  ): Promise<IBackgroundJobDocument | null>;
  markCompleted(
    jobId: string,
    result?: Record<string, unknown>,
    durationMs?: number,
    now?: Date,
  ): Promise<IBackgroundJobDocument | null>;
  recordAttemptFailure(
    jobId: string,
    failure: RecordJobAttemptFailureInput,
    now?: Date,
  ): Promise<IBackgroundJobDocument | null>;
  requeueForRetry(
    workspaceId: string,
    jobId: string,
    now?: Date,
  ): Promise<IBackgroundJobDocument | null>;
  markCancelledInWorkspace(
    workspaceId: string,
    jobId: string,
    reason?: string,
    now?: Date,
  ): Promise<IBackgroundJobDocument | null>;
  markDeadLettered(
    workspaceId: string,
    jobId: string,
    now?: Date,
  ): Promise<IBackgroundJobDocument | null>;
  findRetryDueJobs(asOf: Date, queueName?: QueueName): Promise<IBackgroundJobDocument[]>;
  getWorkspaceJobMetrics(workspaceId: string): Promise<WorkspaceJobMetricsResult>;
}

export class JobRepository
  extends BaseRepository<IBackgroundJobDocument>
  implements IJobRepository
{
  constructor() {
    super(BackgroundJobModel);
  }

  public async createJob(
    data: CreateBackgroundJobRecord,
  ): Promise<IBackgroundJobDocument> {
    return this.create({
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
    });
  }

  public async findByIdInWorkspace(
    workspaceId: string,
    jobId: string,
  ): Promise<IBackgroundJobDocument | null> {
    return this.model.findOne({ _id: jobId, workspaceId, isDeleted: false }).exec();
  }

  public async findByIdempotencyKey(
    workspaceId: string,
    idempotencyKey: string,
  ): Promise<IBackgroundJobDocument | null> {
    return this.model
      .findOne({ workspaceId, idempotencyKey, isDeleted: false })
      .exec();
  }

  public async listByWorkspace(
    workspaceId: string,
    query: Partial<ListJobsQueryInput> = {},
  ): Promise<PaginatedResult<IBackgroundJobDocument>> {
    const filter: QueryFilter<IBackgroundJobDocument> = {
      workspaceId,
      isDeleted: false,
    };

    if (query.queueName) {
      filter.queueName = query.queueName;
    }
    if (query.status) {
      filter.status = query.status;
    }
    if (query.channelId) {
      filter.channelId = query.channelId;
    }
    if (query.jobName) {
      filter.jobName = query.jobName;
    }
    if (query.search) {
      const pattern = new RegExp(escapeRegExp(query.search), 'i');
      filter.$or = [
        { jobName: pattern },
        { lastError: pattern },
        { idempotencyKey: pattern },
      ];
    }

    return this.findMany(filter, {
      page: query.page,
      limit: query.limit,
      sort: { createdAt: -1 },
    });
  }

  public async markActive(
    jobId: string,
    attemptNumber: number,
    now: Date = new Date(),
  ): Promise<IBackgroundJobDocument | null> {
    const existing = await this.model.findOne({ _id: jobId, isDeleted: false }).exec();
    if (!existing) {
      return null;
    }

    existing.status = JobStatus.ACTIVE;
    existing.attemptsMade = Math.max(existing.attemptsMade, attemptNumber);
    existing.startedAt = existing.startedAt ?? now;
    existing.nextRetryAt = undefined;
    return existing.save();
  }

  public async updateProgress(
    jobId: string,
    progressPercent: number,
    progressMessage?: string,
  ): Promise<IBackgroundJobDocument | null> {
    const clamped = Math.max(0, Math.min(100, Math.round(progressPercent)));
    return this.model
      .findOneAndUpdate(
        { _id: jobId, isDeleted: false },
        {
          $set: {
            progressPercent: clamped,
            ...(progressMessage !== undefined ? { progressMessage } : {}),
          },
        },
        { new: true },
      )
      .exec();
  }

  public async markCompleted(
    jobId: string,
    result?: Record<string, unknown>,
    durationMs?: number,
    now: Date = new Date(),
  ): Promise<IBackgroundJobDocument | null> {
    const existing = await this.model.findOne({ _id: jobId, isDeleted: false }).exec();
    if (!existing) {
      return null;
    }

    const attemptNumber = Math.max(1, existing.attemptsMade);
    existing.status = JobStatus.COMPLETED;
    existing.progressPercent = 100;
    existing.result = result;
    existing.completedAt = now;
    existing.nextRetryAt = undefined;
    existing.attemptLogs.push({
      attemptNumber,
      startedAt: existing.startedAt ?? now,
      finishedAt: now,
      durationMs: durationMs ?? Math.max(0, now.getTime() - (existing.startedAt ?? now).getTime()),
      status: 'SUCCEEDED',
      retryable: true,
    });

    return existing.save();
  }

  public async recordAttemptFailure(
    jobId: string,
    failure: RecordJobAttemptFailureInput,
    now: Date = new Date(),
  ): Promise<IBackgroundJobDocument | null> {
    const existing = await this.model.findOne({ _id: jobId, isDeleted: false }).exec();
    if (!existing) {
      return null;
    }

    existing.attemptsMade = Math.max(existing.attemptsMade, failure.attemptNumber);
    existing.status = failure.nextStatus;
    existing.lastError = failure.errorMessage;
    existing.lastErrorCode = failure.errorCode;
    existing.nextRetryAt =
      failure.nextStatus === JobStatus.RETRYING ? failure.nextRetryAt : undefined;
    if (
      failure.nextStatus === JobStatus.FAILED ||
      failure.nextStatus === JobStatus.DEAD_LETTER
    ) {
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

    return existing.save();
  }

  public async requeueForRetry(
    workspaceId: string,
    jobId: string,
    now: Date = new Date(),
  ): Promise<IBackgroundJobDocument | null> {
    const existing = await this.findByIdInWorkspace(workspaceId, jobId);
    if (!existing) {
      return null;
    }

    existing.status = JobStatus.QUEUED;
    existing.progressPercent = 0;
    existing.nextRetryAt = undefined;
    existing.failedAt = undefined;
    existing.queuedAt = now;
    // Ensure at least one additional retry attempt remains if already at limit
    if (existing.attemptsMade >= existing.retryPolicy.maxAttempts) {
      existing.retryPolicy = {
        ...existing.retryPolicy,
        maxAttempts: existing.attemptsMade + 1,
      };
    }

    return existing.save();
  }

  public async markCancelledInWorkspace(
    workspaceId: string,
    jobId: string,
    reason?: string,
    now: Date = new Date(),
  ): Promise<IBackgroundJobDocument | null> {
    const existing = await this.findByIdInWorkspace(workspaceId, jobId);
    if (!existing) {
      return null;
    }

    existing.status = JobStatus.CANCELLED;
    existing.nextRetryAt = undefined;
    existing.failedAt = now;
    if (reason) {
      existing.progressMessage = `Cancelled: ${reason}`;
    }
    return existing.save();
  }

  public async markDeadLettered(
    workspaceId: string,
    jobId: string,
    now: Date = new Date(),
  ): Promise<IBackgroundJobDocument | null> {
    const existing = await this.findByIdInWorkspace(workspaceId, jobId);
    if (!existing) {
      return null;
    }
    existing.status = JobStatus.DEAD_LETTER;
    existing.nextRetryAt = undefined;
    existing.failedAt = existing.failedAt ?? now;
    return existing.save();
  }

  public async findRetryDueJobs(
    asOf: Date,
    queueName?: QueueName,
  ): Promise<IBackgroundJobDocument[]> {
    const filter: QueryFilter<IBackgroundJobDocument> = {
      status: JobStatus.RETRYING,
      isDeleted: false,
      nextRetryAt: { $lte: asOf },
    };
    if (queueName) {
      filter.queueName = queueName;
    }

    return this.model.find(filter).sort({ nextRetryAt: 1 }).exec();
  }

  public async getWorkspaceJobMetrics(workspaceId: string): Promise<WorkspaceJobMetricsResult> {
    const byStatus = createEmptyJobStatusCounts();
    const byQueue = Object.values(QueueName).reduce(
      (acc, queueName) => {
        acc[queueName] = { total: 0, byStatus: createEmptyJobStatusCounts() };
        return acc;
      },
      {} as Record<QueueName, { total: number; byStatus: JobStatusCounts }>,
    );

    const rows = await this.model
      .aggregate<{
        _id: { queueName: QueueName; status: JobStatus };
        count: number;
      }>([
        { $match: { workspaceId, isDeleted: false } },
        {
          $group: {
            _id: { queueName: '$queueName', status: '$status' },
            count: { $sum: 1 },
          },
        },
      ])
      .exec();

    let total = 0;
    for (const row of rows) {
      const count = row.count ?? 0;
      const queueName = row._id.queueName;
      const status = row._id.status;
      total += count;
      if (status in byStatus) {
        byStatus[status] += count;
      }
      if (queueName in byQueue && status in byQueue[queueName].byStatus) {
        byQueue[queueName].total += count;
        byQueue[queueName].byStatus[status] += count;
      }
    }

    return { total, byStatus, byQueue };
  }
}

export const jobRepository = new JobRepository();
