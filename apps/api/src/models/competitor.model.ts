import mongoose, { Schema, type Document } from 'mongoose';
import {
  CompetitorStatusEnum,
  type CompetitorRecentVideo,
  type CompetitorStatus,
} from '@yt-studio/shared';
import { toJSONPlugin } from '../database/plugins/toJSON.plugin.js';
import {
  softDeletePlugin,
  type SoftDeleteDocument,
} from '../database/plugins/soft-delete.plugin.js';

export interface ICompetitorDocument extends Document, SoftDeleteDocument {
  workspaceId: string;
  channelId?: string;
  youtubeChannelId: string;
  title: string;
  handle?: string;
  status: CompetitorStatus;
  nicheTags: string[];
  subscriberCount: number;
  totalViews: number;
  videoCount: number;
  avgViewsPerVideo: number;
  uploadCadencePerWeek: number;
  recentVideos: CompetitorRecentVideo[];
  lastSyncedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const CompetitorRecentVideoMongooseSchema = new Schema<CompetitorRecentVideo>(
  {
    youtubeVideoId: { type: String, required: true, trim: true },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    publishedAt: { type: Date, required: true },
    views: { type: Number, default: 0, min: 0 },
    likes: { type: Number, default: 0, min: 0 },
    comments: { type: Number, default: 0, min: 0 },
    durationSeconds: { type: Number, default: 480, min: 1 },
    viewsPerHour: { type: Number, default: 0, min: 0 },
  },
  { _id: false },
);

const CompetitorMongooseSchema = new Schema<ICompetitorDocument>(
  {
    workspaceId: { type: String, required: true, index: true },
    channelId: { type: String, required: false, index: true },
    youtubeChannelId: { type: String, required: true, trim: true },
    title: { type: String, required: true, trim: true, maxlength: 120 },
    handle: { type: String, required: false, trim: true, maxlength: 60 },
    status: {
      type: String,
      enum: CompetitorStatusEnum.options,
      default: 'ACTIVE',
      index: true,
    },
    nicheTags: { type: [String], default: [] },
    subscriberCount: { type: Number, default: 0, min: 0 },
    totalViews: { type: Number, default: 0, min: 0 },
    videoCount: { type: Number, default: 0, min: 0 },
    avgViewsPerVideo: { type: Number, default: 0, min: 0 },
    uploadCadencePerWeek: { type: Number, default: 1, min: 0 },
    recentVideos: { type: [CompetitorRecentVideoMongooseSchema], default: [] },
    lastSyncedAt: { type: Date, required: true, default: () => new Date() },
  },
  {
    timestamps: true,
    collection: 'competitors',
  },
);

CompetitorMongooseSchema.plugin(toJSONPlugin);
CompetitorMongooseSchema.plugin(softDeletePlugin);
CompetitorMongooseSchema.index({ workspaceId: 1, channelId: 1, createdAt: -1 });
CompetitorMongooseSchema.index(
  { workspaceId: 1, youtubeChannelId: 1 },
  { unique: true, partialFilterExpression: { isDeleted: false } },
);

export const CompetitorModel =
  (mongoose.models['Competitor'] as mongoose.Model<ICompetitorDocument> | undefined) ??
  mongoose.model<ICompetitorDocument>('Competitor', CompetitorMongooseSchema);
