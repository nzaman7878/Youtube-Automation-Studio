import { z } from 'zod';
import { QUEUE_DEFINITIONS, QueueName } from '../config/queues.js';

export enum JobStatus {
  QUEUED = 'QUEUED',
  ACTIVE = 'ACTIVE',
  COMPLETED = 'COMPLETED',
  FAILED = 'FAILED',
  RETRYING = 'RETRYING',
  DEAD_LETTER = 'DEAD_LETTER',
  CANCELLED = 'CANCELLED',
}

export enum BackoffStrategy {
  EXPONENTIAL = 'EXPONENTIAL',
  FIXED = 'FIXED',
}

export const JobStatusSchema = z.nativeEnum(JobStatus);
export const BackoffStrategySchema = z.nativeEnum(BackoffStrategy);
export const QueueNameSchema = z.nativeEnum(QueueName);

export const JobRetryPolicySchema = z.object({
  maxAttempts: z.number().int().min(1).max(20).default(3),
  backoffStrategy: BackoffStrategySchema.default(BackoffStrategy.EXPONENTIAL),
  baseDelayMs: z.number().int().min(0).max(300_000).default(3000),
  maxDelayMs: z.number().int().min(0).max(3_600_000).default(300_000),
  jitter: z.boolean().default(true),
});

export const JobAttemptLogSchema = z.object({
  attemptNumber: z.number().int().positive(),
  startedAt: z.date(),
  finishedAt: z.date().optional(),
  durationMs: z.number().nonnegative().optional(),
  status: z.enum(['SUCCEEDED', 'FAILED']),
  errorMessage: z.string().optional(),
  errorCode: z.string().optional(),
  retryable: z.boolean().default(true),
  scheduledRetryAt: z.date().optional(),
});

export const BackgroundJobSchema = z.object({
  id: z.string(),
  workspaceId: z.string().trim().min(1),
  channelId: z.string().trim().min(1).optional(),
  queueName: QueueNameSchema,
  jobName: z.string().trim().min(1).max(120),
  bullJobId: z.string().optional(),
  idempotencyKey: z.string().optional(),
  status: JobStatusSchema.default(JobStatus.QUEUED),
  progressPercent: z.number().min(0).max(100).default(0),
  progressMessage: z.string().max(500).optional(),
  payload: z.record(z.unknown()).default({}),
  result: z.record(z.unknown()).optional(),
  retryPolicy: JobRetryPolicySchema,
  attemptsMade: z.number().int().nonnegative().default(0),
  attemptLogs: z.array(JobAttemptLogSchema).default([]),
  lastError: z.string().optional(),
  lastErrorCode: z.string().optional(),
  nextRetryAt: z.date().optional(),
  queuedAt: z.date(),
  startedAt: z.date().optional(),
  completedAt: z.date().optional(),
  failedAt: z.date().optional(),
  isDeleted: z.boolean().default(false),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export const CreateBackgroundJobSchema = z.object({
  workspaceId: z.string().trim().min(1, 'workspaceId is required'),
  channelId: z.string().trim().min(1).optional(),
  queueName: QueueNameSchema,
  jobName: z.string().trim().min(1, 'jobName is required').max(120),
  payload: z.record(z.unknown()).default({}),
  idempotencyKey: z.string().trim().min(1).optional(),
  retryPolicy: JobRetryPolicySchema.partial().optional(),
});

export const ListJobsQuerySchema = z.object({
  queueName: QueueNameSchema.optional(),
  status: JobStatusSchema.optional(),
  channelId: z.string().trim().min(1).optional(),
  jobName: z.string().trim().min(1).max(120).optional(),
  search: z.string().trim().min(1).max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

function emptyObjectDefault<T extends z.ZodTypeAny>(schema: T) {
  return z.preprocess((val) => (val === undefined ? {} : val), schema);
}

export const ManualRetryJobRequestSchema = emptyObjectDefault(
  z.object({
    workspaceId: z.string().trim().min(1).optional(),
    note: z.string().trim().max(500).optional(),
  }),
);

export const CancelJobRequestSchema = emptyObjectDefault(
  z.object({
    workspaceId: z.string().trim().min(1).optional(),
    reason: z.string().trim().max(500).optional(),
  }),
);

export const DiscardDlqRequestSchema = emptyObjectDefault(
  z.object({
    workspaceId: z.string().trim().min(1).optional(),
    note: z.string().trim().max(500).optional(),
  }),
);

export const TriggerScheduleRequestSchema = emptyObjectDefault(
  z.object({
    workspaceId: z.string().trim().min(1).optional(),
  }),
);

export const SeedSchedulesRequestSchema = emptyObjectDefault(
  z.object({
    workspaceId: z.string().trim().min(1).optional(),
    channelId: z.string().trim().min(1).optional(),
  }),
);

export const DlqStatusEnum = z.enum(['PENDING_REVIEW', 'REPLAYED', 'DISCARDED']);
export const AlertSeverityEnum = z.enum(['WARNING', 'CRITICAL']);

export const DeadLetterEntrySchema = z.object({
  id: z.string(),
  workspaceId: z.string().trim().min(1),
  channelId: z.string().trim().min(1).optional(),
  originalJobId: z.string().trim().min(1),
  queueName: QueueNameSchema,
  jobName: z.string().trim().min(1),
  payload: z.record(z.unknown()).default({}),
  errorMessage: z.string(),
  errorCode: z.string(),
  retryable: z.boolean(),
  attemptsMade: z.number().int().nonnegative(),
  attemptLogs: z.array(JobAttemptLogSchema).default([]),
  status: DlqStatusEnum.default('PENDING_REVIEW'),
  replayedJobId: z.string().optional(),
  resolvedByUserId: z.string().optional(),
  resolvedAt: z.date().optional(),
  resolutionNote: z.string().max(500).optional(),
  alertDispatched: z.boolean().default(false),
  deadLetteredAt: z.date(),
  isDeleted: z.boolean().default(false),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export const ListDlqQuerySchema = z.object({
  queueName: QueueNameSchema.optional(),
  status: DlqStatusEnum.optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const ReplayDlqRequestSchema = emptyObjectDefault(
  z.object({
    workspaceId: z.string().trim().min(1).optional(),
    note: z.string().trim().max(500).optional(),
  }),
);

export type JobStatusCounts = Record<JobStatus, number>;

export interface QueueDashboardMetric {
  queueName: QueueName;
  description: string;
  concurrency: number;
  defaultAttempts: number;
  backoffDelayMs: number;
  isDeadLetterQueue: boolean;
  total: number;
  byStatus: JobStatusCounts;
}

export interface JobDashboardSummary {
  workspaceId: string;
  generatedAt: string;
  totalJobs: number;
  byStatus: JobStatusCounts;
  queues: QueueDashboardMetric[];
  dlq: {
    pendingReview: number;
    replayed: number;
    discarded: number;
    total: number;
  };
  schedules: {
    enabled: number;
    disabled: number;
    total: number;
  };
}

export type JobRetryPolicy = z.infer<typeof JobRetryPolicySchema>;
export type JobAttemptLog = z.infer<typeof JobAttemptLogSchema>;
export type BackgroundJob = z.infer<typeof BackgroundJobSchema>;
export type CreateBackgroundJobInput = z.infer<typeof CreateBackgroundJobSchema>;
export type ListJobsQueryInput = z.infer<typeof ListJobsQuerySchema>;
export type DlqStatus = z.infer<typeof DlqStatusEnum>;
export type AlertSeverity = z.infer<typeof AlertSeverityEnum>;
export type DeadLetterEntry = z.infer<typeof DeadLetterEntrySchema>;
export type ListDlqQueryInput = z.infer<typeof ListDlqQuerySchema>;
export type ReplayDlqInput = z.infer<typeof ReplayDlqRequestSchema>;
export type ManualRetryJobInput = z.infer<typeof ManualRetryJobRequestSchema>;
export type CancelJobInput = z.infer<typeof CancelJobRequestSchema>;
export type DiscardDlqInput = z.infer<typeof DiscardDlqRequestSchema>;
export type TriggerScheduleInput = z.infer<typeof TriggerScheduleRequestSchema>;
export type SeedSchedulesInput = z.infer<typeof SeedSchedulesRequestSchema>;

export const ObservabilityQuerySchema = z.object({
  staleMinutes: z.coerce.number().int().min(1).max(1440).default(15),
});

export type ObservabilityQueryInput = z.infer<typeof ObservabilityQuerySchema>;

export type ObservabilityHealthStatus = 'healthy' | 'degraded' | 'critical';

export interface ErrorCodeCount {
  errorCode: string;
  count: number;
  lastOccurredAt?: string;
}

export interface StaleActiveJobInfo {
  id: string;
  queueName: QueueName;
  jobName: string;
  startedAt: string;
  ageMs: number;
}

export interface QueueObservabilityMetric extends QueueDashboardMetric {
  avgExecutionMs: number;
  maxExecutionMs: number;
  avgQueueWaitMs: number;
  successRatePercent: number;
  failureRatePercent: number;
}

export interface ObservabilityAlert {
  severity: 'WARNING' | 'CRITICAL';
  code: string;
  message: string;
  queueName?: QueueName;
}

export interface WorkspaceQueueObservabilityReport {
  workspaceId: string;
  generatedAt: string;
  status: ObservabilityHealthStatus;
  staleThresholdMinutes: number;
  totals: {
    totalJobs: number;
    queued: number;
    active: number;
    retrying: number;
    completed: number;
    failed: number;
    deadLetter: number;
    cancelled: number;
    successRatePercent: number;
    failureRatePercent: number;
    avgExecutionMs: number;
    avgQueueWaitMs: number;
  };
  dlq: JobDashboardSummary['dlq'];
  schedules: JobDashboardSummary['schedules'];
  realtime: {
    activeSseConnections: number;
  };
  staleActiveJobs: StaleActiveJobInfo[];
  topErrorCodes: ErrorCodeCount[];
  queues: QueueObservabilityMetric[];
  alerts: ObservabilityAlert[];
}

export function resolveDefaultRetryPolicy(
  queueName: QueueName,
  overrides?: Partial<JobRetryPolicy>,
): JobRetryPolicy {
  const queueDef = QUEUE_DEFINITIONS[queueName];
  return JobRetryPolicySchema.parse({
    maxAttempts: overrides?.maxAttempts ?? queueDef.defaultAttempts,
    backoffStrategy: overrides?.backoffStrategy ?? BackoffStrategy.EXPONENTIAL,
    baseDelayMs: overrides?.baseDelayMs ?? queueDef.backoffDelayMs,
    maxDelayMs: overrides?.maxDelayMs ?? 300_000,
    jitter: overrides?.jitter ?? true,
  });
}

/**
 * Computes retry backoff delay in milliseconds for a failed 1-indexed attempt.
 * Exponential formula: min(maxDelayMs, baseDelayMs * 2^(attemptNumber - 1)), optionally jittered 50%-100%.
 */
export function computeJobBackoffDelayMs(
  attemptNumber: number,
  policy: Pick<JobRetryPolicy, 'backoffStrategy' | 'baseDelayMs' | 'maxDelayMs' | 'jitter'>,
  randomFn: () => number = Math.random,
): number {
  if (policy.baseDelayMs <= 0) {
    return 0;
  }

  const exponent = Math.max(0, attemptNumber - 1);
  const raw =
    policy.backoffStrategy === BackoffStrategy.FIXED
      ? policy.baseDelayMs
      : policy.baseDelayMs * Math.pow(2, exponent);

  const capped = Math.min(policy.maxDelayMs, raw);
  if (!policy.jitter) {
    return Math.round(capped);
  }

  const clampedRand = Math.max(0, Math.min(1, randomFn()));
  return Math.round(capped * (0.5 + clampedRand * 0.5));
}

export interface ClassifiedJobError {
  message: string;
  code: string;
  retryable: boolean;
}

const NON_RETRYABLE_ERROR_CODES = new Set([
  'VALIDATION_ERROR',
  'BAD_REQUEST',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFLICT',
  'OAUTH_TOKEN_REVOKED',
  'NON_RETRYABLE_JOB_ERROR',
]);

/**
 * Classifies thrown errors so deterministic validation/auth failures fail fast without pointless retries.
 */
export function classifyJobError(error: unknown): ClassifiedJobError {
  if (error instanceof Error) {
    const record = error as Error & {
      code?: unknown;
      statusCode?: unknown;
      retryable?: unknown;
    };

    const code =
      typeof record.code === 'string' && record.code.trim().length > 0
        ? record.code.trim()
        : 'WORKER_EXECUTION_ERROR';

    if (typeof record.retryable === 'boolean') {
      return { message: error.message, code, retryable: record.retryable };
    }

    if (NON_RETRYABLE_ERROR_CODES.has(code)) {
      return { message: error.message, code, retryable: false };
    }

    if (typeof record.statusCode === 'number') {
      const s = record.statusCode;
      if (s === 400 || s === 401 || s === 403 || s === 404 || s === 409 || s === 422) {
        return { message: error.message, code, retryable: false };
      }
    }

    return { message: error.message, code, retryable: true };
  }

  return {
    message: typeof error === 'string' ? error : 'Unknown job execution error',
    code: 'WORKER_EXECUTION_ERROR',
    retryable: true,
  };
}
