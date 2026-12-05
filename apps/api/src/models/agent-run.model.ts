import mongoose, { Schema, type Document, type Model } from 'mongoose';
import {
  AgentRunStatusEnum,
  AgentType,
  ApprovalGateStatusEnum,
  GuardrailCategoryEnum,
  GuardrailSeverityEnum,
  VideoPipelineStatus,
  type AgentRunStatus,
  type AgentStepTrace,
  type ApprovalReviewMetadata,
  type GuardrailEvaluationResult,
  type GuardrailViolation,
  type TokenUsage,
} from '@yt-studio/shared';
import { toJSONPlugin } from '../database/plugins/toJSON.plugin.js';
import {
  softDeletePlugin,
  type SoftDeleteDocument,
} from '../database/plugins/soft-delete.plugin.js';

export interface IAgentRunDocument extends Document, SoftDeleteDocument {
  workspaceId: string;
  channelId?: string;
  videoId?: string;
  agentType: AgentType;
  stage?: VideoPipelineStatus;
  threadId: string;
  checkpointThreadKey: string;
  status: AgentRunStatus;
  input: Record<string, unknown>;
  output?: Record<string, unknown>;
  rawOutput: string;
  stepTraces: AgentStepTrace[];
  tokenUsage: TokenUsage;
  costUsd: number;
  durationMs: number;
  errorMessage?: string;
  approval?: ApprovalReviewMetadata;
  guardrails?: GuardrailEvaluationResult;
  createdByUserId?: string;
  createdAt: Date;
  updatedAt: Date;
}

const AgentStepTraceSubSchema = new Schema<AgentStepTrace>(
  {
    node: { type: String, required: true },
    status: { type: String, enum: ['STARTED', 'COMPLETED', 'FAILED'], required: true },
    startedAt: { type: Date, required: true },
    finishedAt: { type: Date },
    durationMs: { type: Number, min: 0 },
    outputSummary: { type: String, maxlength: 500 },
    error: { type: String, maxlength: 500 },
  },
  { _id: false },
);

const AgentRunApprovalSubSchema = new Schema<ApprovalReviewMetadata>(
  {
    status: {
      type: String,
      enum: ApprovalGateStatusEnum.options,
      required: true,
    },
    requestedAt: { type: Date },
    reviewedByUserId: { type: String },
    reviewedAt: { type: Date },
    decisionNote: { type: String, maxlength: 1000 },
    editedOutput: { type: Schema.Types.Mixed },
    revisionInstructions: { type: String, maxlength: 1500 },
    resumedRunId: { type: String },
  },
  { _id: false },
);

const AgentRunTokenUsageSubSchema = new Schema<TokenUsage>(
  {
    promptTokens: { type: Number, required: true, min: 0, default: 0 },
    completionTokens: { type: Number, required: true, min: 0, default: 0 },
    totalTokens: { type: Number, required: true, min: 0, default: 0 },
  },
  { _id: false },
);

const AgentRunGuardrailViolationSubSchema = new Schema<GuardrailViolation>(
  {
    ruleId: { type: String, required: true },
    category: { type: String, enum: GuardrailCategoryEnum.options, required: true },
    severity: { type: String, enum: GuardrailSeverityEnum.options, required: true },
    stage: { type: String, enum: ['INPUT', 'OUTPUT', 'MANUAL'], required: true },
    message: { type: String, required: true, maxlength: 400 },
    matchedSnippet: { type: String, maxlength: 120 },
    remediationHint: { type: String, maxlength: 300 },
  },
  { _id: false },
);

const AgentRunGuardrailSubSchema = new Schema<GuardrailEvaluationResult>(
  {
    passed: { type: Boolean, required: true },
    blocked: { type: Boolean, required: true },
    highestSeverity: {
      type: String,
      enum: ['NONE', 'INFO', 'WARN', 'BLOCK'],
      required: true,
    },
    sanitizedText: { type: String },
    violations: { type: [AgentRunGuardrailViolationSubSchema], default: [] },
    checkedAt: { type: Date },
  },
  { _id: false },
);

const AgentRunSchema = new Schema<IAgentRunDocument>(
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
    stage: { type: String, enum: Object.values(VideoPipelineStatus) },
    threadId: { type: String, required: true, index: true },
    checkpointThreadKey: { type: String, required: true },
    status: {
      type: String,
      enum: AgentRunStatusEnum.options,
      required: true,
      default: 'PENDING',
      index: true,
    },
    input: { type: Schema.Types.Mixed, default: () => ({}) },
    output: { type: Schema.Types.Mixed },
    rawOutput: { type: String, default: '' },
    stepTraces: { type: [AgentStepTraceSubSchema], default: [] },
    tokenUsage: { type: AgentRunTokenUsageSubSchema, required: true },
    costUsd: { type: Number, required: true, min: 0, default: 0 },
    durationMs: { type: Number, required: true, min: 0, default: 0 },
    errorMessage: { type: String },
    approval: { type: AgentRunApprovalSubSchema },
    guardrails: { type: AgentRunGuardrailSubSchema },
    createdByUserId: { type: String },
  },
  {
    timestamps: true,
    collection: 'agent_runs',
  },
);

AgentRunSchema.index({ workspaceId: 1, createdAt: -1 });
AgentRunSchema.index({ workspaceId: 1, threadId: 1, createdAt: -1 });

AgentRunSchema.plugin(toJSONPlugin);
AgentRunSchema.plugin(softDeletePlugin);

export const AgentRunModel: Model<IAgentRunDocument> =
  (mongoose.models['AgentRun'] as Model<IAgentRunDocument> | undefined) ||
  mongoose.model<IAgentRunDocument>('AgentRun', AgentRunSchema);
