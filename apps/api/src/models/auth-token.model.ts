import mongoose, { Schema, type Document, type Model } from 'mongoose';
import { toJSONPlugin } from '../database/plugins/toJSON.plugin.js';

export enum AuthTokenType {
  EMAIL_VERIFICATION = 'EMAIL_VERIFICATION',
  PASSWORD_RESET = 'PASSWORD_RESET',
}

export interface IAuthTokenDocument extends Document {
  userId: string;
  type: AuthTokenType;
  tokenHash: string;
  expiresAt: Date;
  usedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const AuthTokenSchema = new Schema<IAuthTokenDocument>(
  {
    userId: {
      type: String,
      required: true,
      index: true,
    },
    type: {
      type: String,
      enum: Object.values(AuthTokenType),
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
    usedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    collection: 'auth_tokens',
  },
);

AuthTokenSchema.plugin(toJSONPlugin);

export const AuthTokenModel: Model<IAuthTokenDocument> =
  (mongoose.models['AuthToken'] as Model<IAuthTokenDocument> | undefined) ||
  mongoose.model<IAuthTokenDocument>('AuthToken', AuthTokenSchema);
