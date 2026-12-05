import mongoose, { Schema, type Document, type Model } from 'mongoose';
import {
  AgentMemoryKindEnum,
  AgentMemoryScopeEnum,
  AgentType,
  type AgentMemoryKind,
  type AgentMemoryScope,
} from '@yt-studio/shared';
import { toJSONPlugin } from '../database/plugins/toJSON.plugin.js';
import {
  softDeletePlugin,
  type SoftDeleteDocument,
} from '../database/plugins/soft-delete.plugin.js';

export interface IAgentMemoryDocument extends Document, SoftDeleteDocument {
  workspaceId: string;
  channelId?: string;
  videoId?: string;
  agentType?: AgentType;
  scope: AgentMemoryScope;
  kind: AgentMemoryKind;
  key: string;
  content: string;
  importance: number;
  tags: string[];
  sourceRunId?: string;
  accessCount: number;
  lastAccessedAt?: Date;
  expiresAt?: Date;
  createdByUserId?: string;
  createdAt: Date;
  updatedAt: Date;
}

const AgentMemorySchema = new Schema<IAgentMemoryDocument>(
  {
    workspaceId: {
      type: String,
      required: true,
      index: true,
    },
    channelId: {
      type: String,
      index: true,
    },
    videoId: {
      type: String,
      index: true,
    },
    agentType: {
      type: String,
      enum: Object.values(AgentType),
    },
    scope: {
      type: String,
      enum: AgentMemoryScopeEnum.options,
      required: true,
      default: 'CHANNEL',
    },
    kind: {
      type: String,
      enum: AgentMemoryKindEnum.options,
      required: true,
      default: 'AUDIENCE_INSIGHT',
    },
    key: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },
    content: {
      type: String,
      required: true,
      trim: true,
      maxlength: 2000,
    },
    importance: {
      type: Number,
      required: true,
      min: 0,
      max: 1,
      default: 0.75,
    },
    tags: {
      type: [String],
      default: [],
    },
    sourceRunId: {
      type: String,
    },
    accessCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    lastAccessedAt: {
      type: Date,
    },
    expiresAt: {
      type: Date,
    },
    createdByUserId: {
      type: String,
    },
  },
  {
    timestamps: true,
    collection: 'agent_memories',
  },
);

AgentMemorySchema.index({ workspaceId: 1, channelId: 1, importance: -1, updatedAt: -1 });
AgentMemorySchema.index(
  { workspaceId: 1, channelId: 1, scope: 1, kind: 1, key: 1 },
  {
    unique: true,
    partialFilterExpression: { isDeleted: false },
  },
);

AgentMemorySchema.plugin(toJSONPlugin);
AgentMemorySchema.plugin(softDeletePlugin);

export const AgentMemoryModel: Model<IAgentMemoryDocument> =
  (mongoose.models.AgentMemory as Model<IAgentMemoryDocument>) ||
  mongoose.model<IAgentMemoryDocument>('AgentMemory', AgentMemorySchema);
