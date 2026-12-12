import mongoose, { Schema, type Document } from 'mongoose';
import {
  WorkspaceKeyScopeEnum,
  type WorkspaceKeyScope,
} from '@yt-studio/shared';
import { toJSONPlugin } from '../database/plugins/toJSON.plugin.js';
import {
  softDeletePlugin,
  type SoftDeleteDocument,
} from '../database/plugins/soft-delete.plugin.js';

export interface IApiKeyDocument extends Document, SoftDeleteDocument {
  workspaceId: string;
  name: string;
  keyPrefix: string;
  keyHash: string;
  scopes: WorkspaceKeyScope[];
  createdByUserId?: string;
  expiresAt?: Date;
  lastUsedAt?: Date;
  revokedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const ApiKeyMongooseSchema = new Schema<IApiKeyDocument>(
  {
    workspaceId: { type: String, required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    keyPrefix: { type: String, required: true, trim: true },
    keyHash: { type: String, required: true, unique: true, select: false },
    scopes: {
      type: [String],
      enum: WorkspaceKeyScopeEnum.options,
      required: true,
    },
    createdByUserId: { type: String, required: false },
    expiresAt: { type: Date, required: false },
    lastUsedAt: { type: Date, required: false },
    revokedAt: { type: Date, required: false },
  },
  {
    timestamps: true,
    collection: 'api_keys',
  },
);

ApiKeyMongooseSchema.plugin(toJSONPlugin);
ApiKeyMongooseSchema.plugin(softDeletePlugin);
ApiKeyMongooseSchema.index({ workspaceId: 1, revokedAt: 1, createdAt: -1 });

export const ApiKeyModel =
  (mongoose.models['ApiKey'] as mongoose.Model<IApiKeyDocument> | undefined) ??
  mongoose.model<IApiKeyDocument>('ApiKey', ApiKeyMongooseSchema);
