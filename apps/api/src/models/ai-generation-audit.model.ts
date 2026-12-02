import mongoose, { Schema, type Document, type Model } from 'mongoose';
import {
  AgentType,
  LlmProviderEnum,
  VideoPipelineStatus,
  type AiAuditStatus,
  type CostMetrics,
  type LlmProvider,
  type TokenUsage,
} from '@yt-studio/shared';
import { toJSONPlugin } from '../database/plugins/toJSON.plugin.js';
import {
  softDeletePlugin,
  type SoftDeleteDocument,
} from '../database/plugins/soft-delete.plugin.js';

export interface IAiGenerationAuditDocument extends Document, SoftDeleteDocument {
  workspaceId: string;
  channelId?: string;
  videoId?: string;
  agentType: AgentType;
  stage?: VideoPipelineStatus;
  provider: LlmProvider;
  modelName: string;
  promptSnapshot: string;
  completionOutput: string;
  structuredOutput?: Record<string, unknown>;
  tokenUsage: TokenUsage;
  costMetrics: CostMetrics;
  status: AiAuditStatus;
  errorMessage?: string;
  createdAt: Date;
  updatedAt: Date;
}

const TokenUsageSubSchema = new Schema<TokenUsage>(
  {
    promptTokens: { type: Number, required: true, min: 0, default: 0 },
    completionTokens: { type: Number, required: true, min: 0, default: 0 },
    totalTokens: { type: Number, required: true, min: 0, default: 0 },
  },
  { _id: false },
);

const CostMetricsSubSchema = new Schema<CostMetrics>(
  {
    costUsd: { type: Number, required: true, min: 0, default: 0 },
    latencyMs: { type: Number, required: true, min: 0, default: 0 },
  },
  { _id: false },
);

const AiGenerationAuditSchema = new Schema<IAiGenerationAuditDocument>(
  {
    workspaceId: { type: String, required: true, index: true },
    channelId: { type: String, index: true },
    videoId: { type: String, index: true },
    agentType: {
      type: String,
      enum: Object.values(AgentType),
      required: true,
      index: true,
    },
    stage: {
      type: String,
      enum: Object.values(VideoPipelineStatus),
    },
    provider: {
      type: String,
      enum: LlmProviderEnum.options,
      required: true,
      index: true,
    },
    modelName: { type: String, required: true, trim: true },
    promptSnapshot: { type: String, required: true, default: '' },
    completionOutput: { type: String, default: '' },
    structuredOutput: { type: Schema.Types.Mixed },
    tokenUsage: { type: TokenUsageSubSchema, required: true },
    costMetrics: { type: CostMetricsSubSchema, required: true },
    status: {
      type: String,
      enum: ['SUCCEEDED', 'FAILED'],
      required: true,
      default: 'SUCCEEDED',
      index: true,
    },
    errorMessage: { type: String },
  },
  {
    timestamps: true,
    collection: 'ai_generation_audits',
  },
);

AiGenerationAuditSchema.index({ workspaceId: 1, createdAt: -1 });
AiGenerationAuditSchema.index({ workspaceId: 1, agentType: 1, createdAt: -1 });

AiGenerationAuditSchema.plugin(toJSONPlugin);
AiGenerationAuditSchema.plugin(softDeletePlugin);

export const AiGenerationAuditModel: Model<IAiGenerationAuditDocument> =
  (mongoose.models['AiGenerationAudit'] as Model<IAiGenerationAuditDocument> | undefined) ||
  mongoose.model<IAiGenerationAuditDocument>('AiGenerationAudit', AiGenerationAuditSchema);
