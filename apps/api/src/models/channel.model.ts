import mongoose, { Schema, type Document, type Model } from 'mongoose';
import {
  YOUTUBE_CHANNEL_ID_REGEX,
  type ChannelMetadata,
  type ChannelQuotaBudget,
  type EncryptedToken,
} from '@yt-studio/shared';
import { toJSONPlugin } from '../database/plugins/toJSON.plugin.js';
import {
  softDeletePlugin,
  type SoftDeleteDocument,
} from '../database/plugins/soft-delete.plugin.js';

export type ChannelSyncStatus = 'SYNCING' | 'IDLE' | 'ERROR';

export interface IChannelCredentials {
  accessTokenEncrypted: EncryptedToken;
  refreshTokenEncrypted: EncryptedToken;
  tokenExpiresAt: Date;
  scopes: string[];
}

export interface IChannelDocument extends Document, SoftDeleteDocument {
  workspaceId: string;
  youtubeChannelId: string;
  uploadsPlaylistId?: string;
  metadata: ChannelMetadata;
  quotaBudget: ChannelQuotaBudget;
  credentials: IChannelCredentials;
  syncStatus: ChannelSyncStatus;
  lastSyncedAt?: Date;
  isActive: boolean;
  isDefault: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const EncryptedTokenSubSchema = new Schema<EncryptedToken>(
  {
    iv: { type: String, required: true },
    ciphertext: { type: String, required: true },
    tag: { type: String, required: true },
    encryptedAt: { type: Date, required: true, default: () => new Date() },
  },
  { _id: false },
);

const ChannelMetadataSubSchema = new Schema<ChannelMetadata>(
  {
    title: { type: String, required: true, trim: true },
    description: { type: String, default: '' },
    customUrl: { type: String },
    thumbnailUrl: { type: String },
    subscriberCount: { type: Number, default: 0, min: 0 },
    videoCount: { type: Number, default: 0, min: 0 },
    viewCount: { type: Number, default: 0, min: 0 },
    defaultLanguage: { type: String, default: 'en' },
    country: { type: String },
  },
  { _id: false },
);

const ChannelQuotaBudgetSubSchema = new Schema<ChannelQuotaBudget>(
  {
    allocatedDailyUnits: { type: Number, default: 10000, min: 1 },
    usedTodayUnits: { type: Number, default: 0, min: 0 },
    lastResetDatePst: { type: String, required: true },
  },
  { _id: false },
);

const ChannelCredentialsSubSchema = new Schema<IChannelCredentials>(
  {
    accessTokenEncrypted: { type: EncryptedTokenSubSchema, required: true },
    refreshTokenEncrypted: { type: EncryptedTokenSubSchema, required: true },
    tokenExpiresAt: { type: Date, required: true },
    scopes: { type: [String], required: true },
  },
  { _id: false },
);

const ChannelSchema = new Schema<IChannelDocument>(
  {
    workspaceId: {
      type: String,
      required: true,
      index: true,
    },
    youtubeChannelId: {
      type: String,
      required: true,
      match: [
        YOUTUBE_CHANNEL_ID_REGEX,
        'Invalid YouTube Channel ID format (must start with UC and be 24 characters)',
      ],
    },
    uploadsPlaylistId: {
      type: String,
    },
    metadata: {
      type: ChannelMetadataSubSchema,
      required: true,
    },
    quotaBudget: {
      type: ChannelQuotaBudgetSubSchema,
      required: true,
    },
    credentials: {
      type: ChannelCredentialsSubSchema,
      required: true,
      select: false,
    },
    syncStatus: {
      type: String,
      enum: ['SYNCING', 'IDLE', 'ERROR'],
      default: 'IDLE',
    },
    lastSyncedAt: {
      type: Date,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    isDefault: {
      type: Boolean,
      default: false,
    },
  },
  {
    timestamps: true,
    collection: 'channels',
  },
);

ChannelSchema.index(
  { workspaceId: 1, youtubeChannelId: 1 },
  { unique: true, partialFilterExpression: { isDeleted: false } },
);

// Never leak encrypted or raw OAuth credential fields in JSON API responses
ChannelSchema.plugin(toJSONPlugin, {
  customTransform: (ret) => {
    delete ret['credentials'];
  },
});
ChannelSchema.plugin(softDeletePlugin);

export const ChannelModel: Model<IChannelDocument> =
  (mongoose.models['Channel'] as Model<IChannelDocument> | undefined) ||
  mongoose.model<IChannelDocument>('Channel', ChannelSchema);
