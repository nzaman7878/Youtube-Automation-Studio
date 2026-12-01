import mongoose, { Schema, type Document, type Model } from 'mongoose';
import {
  QueueName,
  type DlqStatus,
  type JobAttemptLog,
} from '@yt-studio/shared';
import { toJSONPlugin } from '../database/plugins/toJSON.plugin.js';
import {
  softDeletePlugin,
  type SoftDeleteDocument,
} from '../database/plugins/soft-delete.plugin.js';

export interface IDeadLetterDocument extends Document, SoftDeleteDocument {
  workspaceId: string;
  channelId?: string;
  originalJobId: string;
  queueName: QueueName;
  jobName: string;
  payload: Record<string, unknown>;
  errorMessage: string;
  errorCode: string;
  retryable: boolean;
  attemptsMade: number;
  attemptLogs: JobAttemptLog[];
  status: DlqStatus;
  replayedJobId?: string;
  resolvedByUserId?: string;
  resolvedAt?: Date;
  resolutionNote?: string;
  alertDispatched: boolean;
  deadLetteredAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const DlqAttemptLogSubSchema = new Schema<JobAttemptLog>(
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

const DeadLetterSchema = new Schema<IDeadLetterDocument>(
  {
    workspaceId: { type: String, required: true, index: true },
    channelId: { type: String, index: true },
    originalJobId: { type: String, required: true },
    queueName: {
      type: String,
      enum: Object.values(QueueName),
      required: true,
      index: true,
    },
    jobName: { type: String, required: true, trim: true },
    payload: { type: Schema.Types.Mixed, default: () => ({}) },
    errorMessage: { type: String, required: true },
    errorCode: { type: String, required: true },
    retryable: { type: Boolean, required: true },
    attemptsMade: { type: Number, required: true, min: 0 },
    attemptLogs: { type: [DlqAttemptLogSubSchema], default: [] },
    status: {
      type: String,
      enum: ['PENDING_REVIEW', 'REPLAYED', 'DISCARDED'],
      default: 'PENDING_REVIEW',
      index: true,
    },
    replayedJobId: { type: String },
    resolvedByUserId: { type: String },
    resolvedAt: { type: Date },
    resolutionNote: { type: String, maxlength: 500 },
    alertDispatched: { type: Boolean, default: false },
    deadLetteredAt: { type: Date, required: true, default: () => new Date() },
  },
  {
    timestamps: true,
    collection: 'dead_letter_jobs',
  },
);

DeadLetterSchema.index({ workspaceId: 1, status: 1, deadLetteredAt: -1 });
DeadLetterSchema.index(
  { originalJobId: 1 },
  { unique: true, partialFilterExpression: { isDeleted: false } },
);

DeadLetterSchema.plugin(toJSONPlugin);
DeadLetterSchema.plugin(softDeletePlugin);

export const DeadLetterModel: Model<IDeadLetterDocument> =
  (mongoose.models['DeadLetter'] as Model<IDeadLetterDocument> | undefined) ||
  mongoose.model<IDeadLetterDocument>('DeadLetter', DeadLetterSchema);
