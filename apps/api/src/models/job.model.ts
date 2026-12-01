import mongoose, { Schema, type Document, type Model } from 'mongoose';
import {
  BackoffStrategy,
  JobStatus,
  QueueName,
  type JobAttemptLog,
  type JobRetryPolicy,
} from '@yt-studio/shared';
import { toJSONPlugin } from '../database/plugins/toJSON.plugin.js';
import {
  softDeletePlugin,
  type SoftDeleteDocument,
} from '../database/plugins/soft-delete.plugin.js';

export interface IBackgroundJobDocument extends Document, SoftDeleteDocument {
  workspaceId: string;
  channelId?: string;
  queueName: QueueName;
  jobName: string;
  bullJobId?: string;
  idempotencyKey?: string;
  status: JobStatus;
  progressPercent: number;
  progressMessage?: string;
  payload: Record<string, unknown>;
  result?: Record<string, unknown>;
  retryPolicy: JobRetryPolicy;
  attemptsMade: number;
  attemptLogs: JobAttemptLog[];
  lastError?: string;
  lastErrorCode?: string;
  nextRetryAt?: Date;
  queuedAt: Date;
  startedAt?: Date;
  completedAt?: Date;
  failedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const JobRetryPolicySubSchema = new Schema<JobRetryPolicy>(
  {
    maxAttempts: { type: Number, required: true, min: 1, max: 20, default: 3 },
    backoffStrategy: {
      type: String,
      enum: Object.values(BackoffStrategy),
      default: BackoffStrategy.EXPONENTIAL,
    },
    baseDelayMs: { type: Number, required: true, min: 0, default: 3000 },
    maxDelayMs: { type: Number, required: true, min: 0, default: 300_000 },
    jitter: { type: Boolean, default: true },
  },
  { _id: false },
);

const JobAttemptLogSubSchema = new Schema<JobAttemptLog>(
  {
    attemptNumber: { type: Number, required: true, min: 1 },
    startedAt: { type: Date, required: true },
    finishedAt: { type: Date },
    durationMs: { type: Number, min: 0 },
    status: { type: String, enum: ['SUCCEEDED', 'FAILED'], required: true },
    errorMessage: { type: String },
    errorCode: { type: String },
    retryable: { type: Boolean, default: true },
    scheduledRetryAt: { type: Date },
  },
  { _id: false },
);

const BackgroundJobSchema = new Schema<IBackgroundJobDocument>(
  {
    workspaceId: { type: String, required: true, index: true },
    channelId: { type: String, index: true },
    queueName: {
      type: String,
      enum: Object.values(QueueName),
      required: true,
      index: true,
    },
    jobName: { type: String, required: true, trim: true, maxlength: 120 },
    bullJobId: { type: String, index: true },
    idempotencyKey: { type: String },
    status: {
      type: String,
      enum: Object.values(JobStatus),
      default: JobStatus.QUEUED,
      index: true,
    },
    progressPercent: { type: Number, default: 0, min: 0, max: 100 },
    progressMessage: { type: String, maxlength: 500 },
    payload: { type: Schema.Types.Mixed, default: () => ({}) },
    result: { type: Schema.Types.Mixed },
    retryPolicy: { type: JobRetryPolicySubSchema, required: true },
    attemptsMade: { type: Number, default: 0, min: 0 },
    attemptLogs: { type: [JobAttemptLogSubSchema], default: [] },
    lastError: { type: String },
    lastErrorCode: { type: String },
    nextRetryAt: { type: Date },
    queuedAt: { type: Date, required: true, default: () => new Date() },
    startedAt: { type: Date },
    completedAt: { type: Date },
    failedAt: { type: Date },
  },
  {
    timestamps: true,
    collection: 'background_jobs',
  },
);

BackgroundJobSchema.index({ workspaceId: 1, status: 1, createdAt: -1 });
BackgroundJobSchema.index({ status: 1, nextRetryAt: 1 });
BackgroundJobSchema.index(
  { workspaceId: 1, idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: {
      isDeleted: false,
      idempotencyKey: { $type: 'string' },
    },
  },
);

BackgroundJobSchema.plugin(toJSONPlugin);
BackgroundJobSchema.plugin(softDeletePlugin);

export const BackgroundJobModel: Model<IBackgroundJobDocument> =
  (mongoose.models['BackgroundJob'] as Model<IBackgroundJobDocument> | undefined) ||
  mongoose.model<IBackgroundJobDocument>('BackgroundJob', BackgroundJobSchema);
