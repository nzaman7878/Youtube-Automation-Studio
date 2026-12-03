import mongoose, { Schema, type Document, type Model } from 'mongoose';
import {
  AgentType,
  LlmProviderEnum,
  PromptResponseFormatEnum,
  PromptVersionStatusEnum,
  type PromptVariable,
  type PromptVersion,
} from '@yt-studio/shared';
import { toJSONPlugin } from '../database/plugins/toJSON.plugin.js';
import {
  softDeletePlugin,
  type SoftDeleteDocument,
} from '../database/plugins/soft-delete.plugin.js';

export interface IPromptTemplateDocument extends Document, SoftDeleteDocument {
  workspaceId: string;
  key: string;
  name: string;
  description?: string;
  agentType: AgentType;
  activeVersion: number;
  latestVersion: number;
  versions: PromptVersion[];
  createdAt: Date;
  updatedAt: Date;
}

const PromptVariableSubSchema = new Schema<PromptVariable>(
  {
    name: { type: String, required: true, trim: true, maxlength: 64 },
    description: { type: String, maxlength: 240 },
    required: { type: Boolean, default: true },
    defaultValue: { type: String },
  },
  { _id: false },
);

const PromptVersionSubSchema = new Schema<PromptVersion>(
  {
    version: { type: Number, required: true, min: 1 },
    systemPrompt: { type: String, required: true },
    userPromptTemplate: { type: String, required: true },
    variables: { type: [PromptVariableSubSchema], default: [] },
    preferredProvider: { type: String, enum: LlmProviderEnum.options },
    preferredModel: { type: String, trim: true, maxlength: 120 },
    temperature: { type: Number, default: 0.4, min: 0, max: 2 },
    maxTokens: { type: Number, default: 2048, min: 1, max: 65536 },
    responseFormat: {
      type: String,
      enum: PromptResponseFormatEnum.options,
      default: 'json',
    },
    changelog: { type: String, maxlength: 500 },
    status: {
      type: String,
      enum: PromptVersionStatusEnum.options,
      default: 'DRAFT',
    },
    createdByUserId: { type: String },
    createdAt: { type: Date, required: true, default: () => new Date() },
  },
  { _id: false },
);

const PromptTemplateSchema = new Schema<IPromptTemplateDocument>(
  {
    workspaceId: { type: String, required: true, index: true },
    key: { type: String, required: true, trim: true, maxlength: 80 },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    description: { type: String, maxlength: 500 },
    agentType: {
      type: String,
      enum: Object.values(AgentType),
      required: true,
      index: true,
    },
    activeVersion: { type: Number, required: true, default: 0, min: 0 },
    latestVersion: { type: Number, required: true, default: 1, min: 1 },
    versions: { type: [PromptVersionSubSchema], default: [] },
  },
  {
    timestamps: true,
    collection: 'prompt_templates',
  },
);

PromptTemplateSchema.index(
  { workspaceId: 1, key: 1 },
  { unique: true, partialFilterExpression: { isDeleted: false } },
);
PromptTemplateSchema.index({ workspaceId: 1, agentType: 1, updatedAt: -1 });

PromptTemplateSchema.plugin(toJSONPlugin);
PromptTemplateSchema.plugin(softDeletePlugin);

export const PromptTemplateModel: Model<IPromptTemplateDocument> =
  (mongoose.models['PromptTemplate'] as Model<IPromptTemplateDocument> | undefined) ||
  mongoose.model<IPromptTemplateDocument>('PromptTemplate', PromptTemplateSchema);
