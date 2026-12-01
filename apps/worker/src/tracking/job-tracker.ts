import {
  JobStatus,
  QueueName,
  classifyJobError,
  computeJobBackoffDelayMs,
  resolveDefaultRetryPolicy,
  type JobAttemptLog,
  type JobRetryPolicy,
} from '@yt-studio/shared';

export class NonRetryableWorkerError extends Error {
  public readonly code: string;
  public readonly retryable = false;

  constructor(message: string, code = 'NON_RETRYABLE_JOB_ERROR') {
    super(message);
    this.name = 'NonRetryableWorkerError';
    this.code = code;
  }
}

export interface TrackedWorkerJobState {
  jobId: string;
  workspaceId: string;
  queueName: QueueName;
  jobName: string;
  status: JobStatus;
  progressPercent: number;
  progressMessage?: string;
  attemptsMade: number;
  retryPolicy: JobRetryPolicy;
  attemptLogs: JobAttemptLog[];
  lastError?: string;
  lastErrorCode?: string;
  nextRetryAt?: Date;
  result?: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

export interface IJobStatusTracker {
  registerJob(params: {
    jobId: string;
    workspaceId: string;
    queueName: QueueName;
    jobName: string;
    retryPolicy?: Partial<JobRetryPolicy>;
  }): Promise<TrackedWorkerJobState>;
  markActive(jobId: string, attemptNumber: number): Promise<void>;
  reportProgress(jobId: string, progressPercent: number, message?: string): Promise<void>;
  markCompleted(
    jobId: string,
    result?: Record<string, unknown>,
    durationMs?: number,
  ): Promise<void>;
  recordFailure(
    jobId: string,
    error: unknown,
    attemptNumber: number,
    durationMs?: number,
  ): Promise<{ willRetry: boolean; delayMs?: number; nextRetryAt?: Date }>;
  markDeadLettered(jobId: string): Promise<void>;
  getJobState(jobId: string): Promise<TrackedWorkerJobState | null>;
}

/**
 * In-memory lifecycle & retry tracker used by `@yt-studio/worker` tests and standalone runs.
 */
export class InMemoryJobStatusTracker implements IJobStatusTracker {
  private readonly jobs = new Map<string, TrackedWorkerJobState>();
  private readonly nowProvider: () => Date;
  private readonly randomFn: () => number;

  constructor(options?: { nowProvider?: () => Date; randomFn?: () => number }) {
    this.nowProvider = options?.nowProvider ?? (() => new Date());
    this.randomFn = options?.randomFn ?? Math.random;
  }

  public async registerJob(params: {
    jobId: string;
    workspaceId: string;
    queueName: QueueName;
    jobName: string;
    retryPolicy?: Partial<JobRetryPolicy>;
  }): Promise<TrackedWorkerJobState> {
    const now = this.nowProvider();
    const state: TrackedWorkerJobState = {
      jobId: params.jobId,
      workspaceId: params.workspaceId,
      queueName: params.queueName,
      jobName: params.jobName,
      status: JobStatus.QUEUED,
      progressPercent: 0,
      attemptsMade: 0,
      retryPolicy: resolveDefaultRetryPolicy(params.queueName, params.retryPolicy),
      attemptLogs: [],
      createdAt: now,
      updatedAt: now,
    };
    this.jobs.set(params.jobId, state);
    return state;
  }

  public async markActive(jobId: string, attemptNumber: number): Promise<void> {
    const state = this.jobs.get(jobId);
    if (!state) return;
    state.status = JobStatus.ACTIVE;
    state.attemptsMade = Math.max(state.attemptsMade, attemptNumber);
    state.nextRetryAt = undefined;
    state.updatedAt = this.nowProvider();
  }

  public async reportProgress(
    jobId: string,
    progressPercent: number,
    message?: string,
  ): Promise<void> {
    const state = this.jobs.get(jobId);
    if (!state) return;
    state.progressPercent = Math.max(0, Math.min(100, Math.round(progressPercent)));
    if (message !== undefined) {
      state.progressMessage = message;
    }
    state.updatedAt = this.nowProvider();
  }

  public async markCompleted(
    jobId: string,
    result?: Record<string, unknown>,
    durationMs = 0,
  ): Promise<void> {
    const state = this.jobs.get(jobId);
    if (!state) return;
    const now = this.nowProvider();
    state.status = JobStatus.COMPLETED;
    state.progressPercent = 100;
    state.result = result;
    state.nextRetryAt = undefined;
    state.updatedAt = now;
    state.attemptLogs.push({
      attemptNumber: Math.max(1, state.attemptsMade),
      startedAt: now,
      finishedAt: now,
      durationMs,
      status: 'SUCCEEDED',
      retryable: true,
    });
  }

  public async recordFailure(
    jobId: string,
    error: unknown,
    attemptNumber: number,
    durationMs = 0,
  ): Promise<{ willRetry: boolean; delayMs?: number; nextRetryAt?: Date }> {
    const state = this.jobs.get(jobId);
    const classified = classifyJobError(error);

    if (!state) {
      return { willRetry: false };
    }

    const now = this.nowProvider();
    const canRetry = classified.retryable && attemptNumber < state.retryPolicy.maxAttempts;
    let delayMs: number | undefined;
    let nextRetryAt: Date | undefined;

    if (canRetry) {
      delayMs = computeJobBackoffDelayMs(attemptNumber, state.retryPolicy, this.randomFn);
      nextRetryAt = new Date(now.getTime() + delayMs);
    }

    state.attemptsMade = Math.max(state.attemptsMade, attemptNumber);
    state.status = canRetry ? JobStatus.RETRYING : JobStatus.FAILED;
    state.lastError = classified.message;
    state.lastErrorCode = classified.code;
    state.nextRetryAt = nextRetryAt;
    state.updatedAt = now;
    state.attemptLogs.push({
      attemptNumber,
      startedAt: now,
      finishedAt: now,
      durationMs,
      status: 'FAILED',
      errorMessage: classified.message,
      errorCode: classified.code,
      retryable: classified.retryable,
      scheduledRetryAt: nextRetryAt,
    });

    return { willRetry: canRetry, delayMs, nextRetryAt };
  }

  public async markDeadLettered(jobId: string): Promise<void> {
    const state = this.jobs.get(jobId);
    if (!state) return;
    state.status = JobStatus.DEAD_LETTER;
    state.nextRetryAt = undefined;
    state.updatedAt = this.nowProvider();
  }

  public async getJobState(jobId: string): Promise<TrackedWorkerJobState | null> {
    return this.jobs.get(jobId) ?? null;
  }
}
