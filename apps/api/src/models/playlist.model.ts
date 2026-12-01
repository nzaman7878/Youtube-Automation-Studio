import mongoose, { Schema, type Document, type Model } from 'mongoose';
import {
  PrivacyStatus,
  YOUTUBE_PLAYLIST_ID_REGEX,
  YOUTUBE_VIDEO_ID_REGEX,
  type PlaylistItemEntry,
} from '@yt-studio/shared';
import { toJSONPlugin } from '../database/plugins/toJSON.plugin.js';
import {
  softDeletePlugin,
  type SoftDeleteDocument,
} from '../database/plugins/soft-delete.plugin.js';

export interface IPlaylistDocument extends Document, SoftDeleteDocument {
  workspaceId: string;
  channelId: string;
  youtubePlaylistId: string;
  title: string;
  description: string;
  privacyStatus: PrivacyStatus;
  itemCount: number;
  thumbnailUrl?: string;
  items: PlaylistItemEntry[];
  publishedAt?: Date;
  etag?: string;
  lastSyncedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const PlaylistItemEntrySubSchema = new Schema<PlaylistItemEntry>(
  {
    playlistItemId: { type: String, required: true },
    youtubeVideoId: {
      type: String,
      required: true,
      match: [YOUTUBE_VIDEO_ID_REGEX, 'Invalid YouTube Video ID format'],
    },
    title: { type: String, maxlength: 150 },
    position: { type: Number, required: true, min: 0 },
    publishedAt: { type: Date },
    thumbnailUrl: { type: String },
  },
  { _id: false },
);

const PlaylistSchema = new Schema<IPlaylistDocument>(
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
    youtubePlaylistId: {
      type: String,
      required: true,
      match: [YOUTUBE_PLAYLIST_ID_REGEX, 'Invalid YouTube Playlist ID format'],
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 150,
    },
    description: {
      type: String,
      default: '',
      maxlength: 5000,
    },
    privacyStatus: {
      type: String,
      enum: Object.values(PrivacyStatus),
      default: PrivacyStatus.PRIVATE,
    },
    itemCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    thumbnailUrl: {
      type: String,
    },
    items: {
      type: [PlaylistItemEntrySubSchema],
      default: [],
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
    collection: 'playlists',
  },
);

PlaylistSchema.index({ workspaceId: 1, channelId: 1 });
PlaylistSchema.index(
  { channelId: 1, youtubePlaylistId: 1 },
  { unique: true, partialFilterExpression: { isDeleted: false } },
);

PlaylistSchema.plugin(toJSONPlugin);
PlaylistSchema.plugin(softDeletePlugin);

export const PlaylistModel: Model<IPlaylistDocument> =
  (mongoose.models['Playlist'] as Model<IPlaylistDocument> | undefined) ||
  mongoose.model<IPlaylistDocument>('Playlist', PlaylistSchema);
