import mongoose, { Schema, type Document, type Model } from 'mongoose';
import { QueueName } from '@yt-studio/shared';
import { toJSONPlugin } from '../database/plugins/toJSON.plugin.js';
import {
  softDeletePlugin,
  type SoftDeleteDocument,
} from '../database/plugins/soft-delete.plugin.js';

export interface IScheduledTaskDocument extends Document, SoftDeleteDocument {
  workspaceId: string;
  channelId?: string;
  name: string;
  queueName: QueueName;
  jobName: string;
  cronExpression: string;
  timezone: string;
  payload: Record<string, unknown>;
  enabled: boolean;
  nextRunAt: Date;
  lastRunAt?: Date;
  lastJobId?: string;
  lastError?: string;
  runCount: number;
  createdAt: Date;
  updatedAt: Date;
}

const ScheduledTaskSchema = new Schema<IScheduledTaskDocument>(
  {
    workspaceId: { type: String, required: true, index: true },
    channelId: { type: String, index: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    queueName: {
      type: String,
      enum: Object.values(QueueName),
      required: true,
      index: true,
    },
    jobName: { type: String, required: true, trim: true, maxlength: 120 },
    cronExpression: { type: String, required: true, trim: true },
    timezone: { type: String, required: true, default: 'UTC' },
    payload: { type: Schema.Types.Mixed, default: () => ({}) },
    enabled: { type: Boolean, default: true, index: true },
    nextRunAt: { type: Date, required: true },
    lastRunAt: { type: Date },
    lastJobId: { type: String },
    lastError: { type: String },
    runCount: { type: Number, default: 0, min: 0 },
  },
  {
    timestamps: true,
    collection: 'scheduled_tasks',
  },
);

ScheduledTaskSchema.index({ enabled: 1, nextRunAt: 1 });
ScheduledTaskSchema.index(
  { workspaceId: 1, name: 1 },
  { unique: true, partialFilterExpression: { isDeleted: false } },
);

ScheduledTaskSchema.plugin(toJSONPlugin);
ScheduledTaskSchema.plugin(softDeletePlugin);

export const ScheduledTaskModel: Model<IScheduledTaskDocument> =
  (mongoose.models['ScheduledTask'] as Model<IScheduledTaskDocument> | undefined) ||
  mongoose.model<IScheduledTaskDocument>('ScheduledTask', ScheduledTaskSchema);
