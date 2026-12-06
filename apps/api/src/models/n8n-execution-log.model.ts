import mongoose, { Schema, type Document, type Model } from 'mongoose';
import {
  N8nExecutionModeEnum,
  N8nExecutionStatusEnum,
  type N8nExecutionMode,
  type N8nExecutionNodeLog,
  type N8nExecutionStatus,
} from '@yt-studio/shared';
import { toJSONPlugin } from '../database/plugins/toJSON.plugin.js';
import {
  softDeletePlugin,
  type SoftDeleteDocument,
} from '../database/plugins/soft-delete.plugin.js';

export interface IN8nExecutionLogDocument extends Document, SoftDeleteDocument {
  workspaceId: string;
  workflowId: string;
  n8nWorkflowId: string;
  workflowName: string;
  n8nExecutionId: string;
  status: N8nExecutionStatus;
  mode: N8nExecutionMode;
  startedAt: Date;
  finishedAt?: Date;
  durationMs?: number;
  nodeLogs: N8nExecutionNodeLog[];
  summary?: string;
  errorMessage?: string;
  retriedFromExecutionId?: string;
  retryCount: number;
  syncedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const N8nExecutionNodeLogSubSchema = new Schema<N8nExecutionNodeLog>(
  {
    nodeName: { type: String, required: true },
    nodeType: { type: String },
    status: {
      type: String,
      enum: ['SUCCEEDED', 'FAILED', 'RUNNING', 'SKIPPED'],
      required: true,
    },
    executionTimeMs: { type: Number, min: 0 },
    itemsOut: { type: Number, min: 0 },
    errorMessage: { type: String, maxlength: 500 },
  },
  { _id: false },
);

const N8nExecutionLogSchema = new Schema<IN8nExecutionLogDocument>(
  {
    workspaceId: { type: String, required: true, index: true },
    workflowId: { type: String, required: true, index: true },
    n8nWorkflowId: { type: String, required: true, index: true },
    workflowName: { type: String, required: true, trim: true, maxlength: 160 },
    n8nExecutionId: { type: String, required: true, trim: true },
    status: {
      type: String,
      enum: N8nExecutionStatusEnum.options,
      required: true,
      index: true,
    },
    mode: {
      type: String,
      enum: N8nExecutionModeEnum.options,
      default: 'webhook',
    },
    startedAt: { type: Date, required: true, index: true },
    finishedAt: { type: Date },
    durationMs: { type: Number, min: 0 },
    nodeLogs: { type: [N8nExecutionNodeLogSubSchema], default: [] },
    summary: { type: String, maxlength: 500 },
    errorMessage: { type: String, maxlength: 500 },
    retriedFromExecutionId: { type: String },
    retryCount: { type: Number, required: true, min: 0, default: 0 },
    syncedAt: { type: Date, required: true },
  },
  {
    timestamps: true,
    collection: 'n8n_execution_logs',
  },
);

N8nExecutionLogSchema.plugin(toJSONPlugin);
N8nExecutionLogSchema.plugin(softDeletePlugin);

N8nExecutionLogSchema.index(
  { workspaceId: 1, n8nExecutionId: 1 },
  { unique: true, partialFilterExpression: { isDeleted: false } },
);
N8nExecutionLogSchema.index({ workspaceId: 1, startedAt: -1 });

export const N8nExecutionLogModel: Model<IN8nExecutionLogDocument> =
  mongoose.models.N8nExecutionLog ||
  mongoose.model<IN8nExecutionLogDocument>('N8nExecutionLog', N8nExecutionLogSchema);
