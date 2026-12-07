import mongoose, { Schema, type Document, type Model } from 'mongoose';
import { MediaAssetKindEnum, type MediaAssetKind } from '@yt-studio/shared';
import { toJSONPlugin } from '../database/plugins/toJSON.plugin.js';
import {
  softDeletePlugin,
  type SoftDeleteDocument,
} from '../database/plugins/soft-delete.plugin.js';

export interface IMediaAssetDocument extends Document, SoftDeleteDocument {
  workspaceId: string;
  channelId?: string;
  videoId?: string;
  kind: MediaAssetKind;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  storageKey: string;
  publicUrl?: string;
  width?: number;
  height?: number;
  durationSeconds?: number;
  tags: string[];
  createdByUserId?: string;
  createdAt: Date;
  updatedAt: Date;
}

const MediaAssetSchema = new Schema<IMediaAssetDocument>(
  {
    workspaceId: { type: String, required: true, index: true },
    channelId: { type: String, index: true },
    videoId: { type: String, index: true },
    kind: {
      type: String,
      enum: MediaAssetKindEnum.options,
      required: true,
      index: true,
    },
    filename: { type: String, required: true, trim: true, maxlength: 200 },
    mimeType: { type: String, required: true, trim: true, maxlength: 120 },
    sizeBytes: { type: Number, required: true, min: 1 },
    storageKey: { type: String, required: true, trim: true, maxlength: 300 },
    publicUrl: { type: String, trim: true },
    width: { type: Number, min: 1 },
    height: { type: Number, min: 1 },
    durationSeconds: { type: Number, min: 0 },
    tags: { type: [String], default: [] },
    createdByUserId: { type: String },
  },
  {
    timestamps: true,
    collection: 'media_assets',
  },
);

MediaAssetSchema.plugin(toJSONPlugin);
MediaAssetSchema.plugin(softDeletePlugin);

MediaAssetSchema.index({ workspaceId: 1, kind: 1, createdAt: -1 });
MediaAssetSchema.index({ workspaceId: 1, videoId: 1 });

export const MediaAssetModel: Model<IMediaAssetDocument> =
  mongoose.models.MediaAsset ||
  mongoose.model<IMediaAssetDocument>('MediaAsset', MediaAssetSchema);
