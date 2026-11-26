import mongoose, { Schema, type Document, type Model } from 'mongoose';
import {
  SubscriptionTier,
  UserRole,
  type WorkspaceMember,
  type WorkspaceQuotaConfig,
} from '@yt-studio/shared';
import { toJSONPlugin } from '../database/plugins/toJSON.plugin.js';
import {
  softDeletePlugin,
  type SoftDeleteDocument,
} from '../database/plugins/soft-delete.plugin.js';

export interface IWorkspaceDocument extends Document, SoftDeleteDocument {
  name: string;
  slug: string;
  tier: SubscriptionTier;
  ownerId: string;
  members: WorkspaceMember[];
  quotaConfig: WorkspaceQuotaConfig;
  createdAt: Date;
  updatedAt: Date;
}

const WorkspaceMemberSubSchema = new Schema<WorkspaceMember>(
  {
    userId: { type: String, required: true },
    role: { type: String, enum: Object.values(UserRole), required: true },
    joinedAt: { type: Date, default: () => new Date() },
  },
  { _id: false },
);

const WorkspaceQuotaConfigSubSchema = new Schema<WorkspaceQuotaConfig>(
  {
    dailyQuotaLimit: { type: Number, default: 10000 },
    reservedUploadQuota: { type: Number, default: 6000 },
    circuitBreakerPercent: { type: Number, default: 85 },
  },
  { _id: false },
);

const WorkspaceSchema = new Schema<IWorkspaceDocument>(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 100,
    },
    slug: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    tier: {
      type: String,
      enum: Object.values(SubscriptionTier),
      default: SubscriptionTier.STARTER,
    },
    ownerId: {
      type: String,
      required: true,
      index: true,
    },
    members: {
      type: [WorkspaceMemberSubSchema],
      default: [],
    },
    quotaConfig: {
      type: WorkspaceQuotaConfigSubSchema,
      default: () => ({
        dailyQuotaLimit: 10000,
        reservedUploadQuota: 6000,
        circuitBreakerPercent: 85,
      }),
    },
  },
  {
    timestamps: true,
    collection: 'workspaces',
  },
);

WorkspaceSchema.index({ 'members.userId': 1 });
WorkspaceSchema.plugin(toJSONPlugin);
WorkspaceSchema.plugin(softDeletePlugin);

export const WorkspaceModel: Model<IWorkspaceDocument> =
  (mongoose.models['Workspace'] as Model<IWorkspaceDocument> | undefined) ||
  mongoose.model<IWorkspaceDocument>('Workspace', WorkspaceSchema);
