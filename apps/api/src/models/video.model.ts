import mongoose, { Schema, type Document, type Model } from 'mongoose';
import {
  PrivacyStatus,
  VideoPipelineStatus,
  YOUTUBE_VIDEO_ID_REGEX,
  type ResumableUploadState,
  type VideoAssets,
  type VideoMetadata,
  type VideoScriptSectionInput,
  type VideoStatistics,
} from '@yt-studio/shared';
import { toJSONPlugin } from '../database/plugins/toJSON.plugin.js';
import {
  softDeletePlugin,
  type SoftDeleteDocument,
} from '../database/plugins/soft-delete.plugin.js';

export interface VideoScriptState {
  openingHook: string;
  hookVisualDirection?: string;
  sections: VideoScriptSectionInput[];
  closingCta: string;
  ctaType: 'SUBSCRIBE' | 'COMMENT' | 'LEAD_MAGNET' | 'NEXT_VIDEO' | 'PRODUCT' | 'CUSTOM';
  bRollNotes: string[];
  pacingNotes?: string;
  wordCount: number;
  estimatedDurationSeconds: number;
  sourceAgentRunId?: string;
  updatedAt: Date;
}

export interface IVideoDocument extends Document, SoftDeleteDocument {
  workspaceId: string;
  channelId: string;
  youtubeVideoId?: string;
  status: VideoPipelineStatus;
  metadata: VideoMetadata;
  assets: VideoAssets;
  statistics: VideoStatistics;
  resumableUpload?: ResumableUploadState;
  script?: VideoScriptState;
  uploadProgressPercent: number;
  activeABTestId?: string;
  publishedAt?: Date;
  etag?: string;
  lastSyncedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const VideoMetadataSubSchema = new Schema<VideoMetadata>(
  {
    title: { type: String, required: true, trim: true, maxlength: 100 },
    description: { type: String, default: '', maxlength: 5000 },
    tags: { type: [String], default: [] },
    categoryId: { type: String, default: '27' },
    privacyStatus: {
      type: String,
      enum: Object.values(PrivacyStatus),
      default: PrivacyStatus.PRIVATE,
    },
    scheduledPublishTime: { type: Date },
    playlistIds: { type: [String], default: [] },
  },
  { _id: false },
);

const VideoAssetsSubSchema = new Schema<VideoAssets>(
  {
    thumbnailUrl: { type: String },
    thumbnailStorageKey: { type: String },
    videoStorageKey: { type: String },
    durationSeconds: { type: Number, min: 0 },
    resolution: { type: String },
    srtStorageKey: { type: String },
  },
  { _id: false },
);

const VideoStatisticsSubSchema = new Schema<VideoStatistics>(
  {
    viewCount: { type: Number, default: 0, min: 0 },
    likeCount: { type: Number, default: 0, min: 0 },
    commentCount: { type: Number, default: 0, min: 0 },
  },
  { _id: false },
);

const ResumableUploadSubSchema = new Schema<ResumableUploadState>(
  {
    sessionUri: { type: String },
    totalBytes: { type: Number, required: true, min: 1 },
    uploadedBytes: { type: Number, default: 0, min: 0 },
    chunkSizeBytes: { type: Number, default: 8 * 1024 * 1024, min: 1 },
    mimeType: { type: String, required: true },
    status: {
      type: String,
      enum: ['INITIATED', 'UPLOADING', 'COMPLETED', 'FAILED'],
      required: true,
    },
    initiatedAt: { type: Date, required: true },
    completedAt: { type: Date },
    lastError: { type: String },
  },
  { _id: false },
);

const VideoSchema = new Schema<IVideoDocument>(
  {
    workspaceId: {
      type: String,
      required: true,
      index: true,
    },
    channelId: {
      type: String,
      required: true,
      index: true,
    },
    youtubeVideoId: {
      type: String,
      match: [YOUTUBE_VIDEO_ID_REGEX, 'Invalid YouTube Video ID format'],
    },
    status: {
      type: String,
      enum: Object.values(VideoPipelineStatus),
      default: VideoPipelineStatus.IDEA,
    },
    metadata: {
      type: VideoMetadataSubSchema,
      required: true,
    },
    assets: {
      type: VideoAssetsSubSchema,
      default: () => ({}),
    },
    statistics: {
      type: VideoStatisticsSubSchema,
      default: () => ({ viewCount: 0, likeCount: 0, commentCount: 0 }),
    },
    resumableUpload: {
      type: ResumableUploadSubSchema,
    },
    script: {
      type: Schema.Types.Mixed,
    },
    uploadProgressPercent: {
      type: Number,
      default: 0,
      min: 0,
      max: 100,
    },
    activeABTestId: {
      type: String,
    },
    publishedAt: {
      type: Date,
    },
    etag: {
      type: String,
    },
    lastSyncedAt: {
      type: Date,
    },
  },
  {
    timestamps: true,
    collection: 'videos',
  },
);

VideoSchema.index({ workspaceId: 1, channelId: 1, status: 1 });
VideoSchema.index({ channelId: 1, status: 1 });
VideoSchema.index({ 'metadata.scheduledPublishTime': 1 });
VideoSchema.index(
  { channelId: 1, youtubeVideoId: 1 },
  {
    unique: true,
    partialFilterExpression: {
      isDeleted: false,
      youtubeVideoId: { $type: 'string' },
    },
  },
);

// Omit raw signed Google resumable sessionUri from JSON API responses while preserving progress metadata
VideoSchema.plugin(toJSONPlugin, {
  customTransform: (ret) => {
    const upload = ret['resumableUpload'];
    if (upload && typeof upload === 'object' && !Array.isArray(upload)) {
      const sanitized = { ...(upload as Record<string, unknown>) };
      delete sanitized['sessionUri'];
      ret['resumableUpload'] = sanitized;
    }
  },
});
VideoSchema.plugin(softDeletePlugin);

export const VideoModel: Model<IVideoDocument> =
  (mongoose.models['Video'] as Model<IVideoDocument> | undefined) ||
  mongoose.model<IVideoDocument>('Video', VideoSchema);
