import mongoose, { Schema, type Document, type Model } from 'mongoose';
import { toJSONPlugin } from '../database/plugins/toJSON.plugin.js';

export interface IRefreshTokenDocument extends Document {
  userId: string;
  familyId: string;
  tokenHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
  replacedByTokenHash: string | null;
  ipAddress?: string;
  userAgent?: string;
  createdAt: Date;
  updatedAt: Date;
}

const RefreshTokenSchema = new Schema<IRefreshTokenDocument>(
  {
    userId: {
      type: String,
      required: true,
      index: true,
    },
    familyId: {
      type: String,
      required: true,
      index: true,
    },
    tokenHash: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    expiresAt: {
      type: Date,
      required: true,
      index: { expireAfterSeconds: 0 },
    },
    revokedAt: {
      type: Date,
      default: null,
    },
    replacedByTokenHash: {
      type: String,
      default: null,
    },
    ipAddress: {
      type: String,
    },
    userAgent: {
      type: String,
    },
  },
  {
    timestamps: true,
    collection: 'refresh_tokens',
  },
);

RefreshTokenSchema.plugin(toJSONPlugin);

export const RefreshTokenModel: Model<IRefreshTokenDocument> =
  (mongoose.models['RefreshToken'] as Model<IRefreshTokenDocument> | undefined) ||
  mongoose.model<IRefreshTokenDocument>('RefreshToken', RefreshTokenSchema);
