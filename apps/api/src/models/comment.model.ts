import mongoose, { Schema, type Document } from 'mongoose';
import {
  CommentCategory,
  ModerationStatus,
  type CommentAuthor,
  type CommentDraftReply,
} from '@yt-studio/shared';
import { toJSONPlugin } from '../database/plugins/toJSON.plugin.js';
import {
  softDeletePlugin,
  type SoftDeleteDocument,
} from '../database/plugins/soft-delete.plugin.js';

export interface ICommentDocument extends Document, SoftDeleteDocument {
  workspaceId: string;
  channelId: string;
  videoId?: string;
  youtubeCommentId: string;
  parentYoutubeCommentId?: string;
  text: string;
  author: CommentAuthor;
  likeCount: number;
  category: CommentCategory;
  sentimentScore: number;
  moderationStatus: ModerationStatus;
  draftReply?: CommentDraftReply;
  moderationNote?: string;
  publishedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const CommentAuthorMongooseSchema = new Schema<CommentAuthor>(
  {
    displayName: { type: String, required: true, trim: true },
    channelId: { type: String, required: true, trim: true },
    profileImageUrl: { type: String, required: false },
    isChannelOwner: { type: Boolean, default: false },
  },
  { _id: false },
);

const CommentDraftReplyMongooseSchema = new Schema<CommentDraftReply>(
  {
    replyText: { type: String, required: true, trim: true, maxlength: 500 },
    generatedByAgent: { type: String, required: true, trim: true },
    generatedAt: { type: Date, required: true },
    approvedByUserId: { type: String, required: false },
    approvedAt: { type: Date, required: false },
    publishedToYouTube: { type: Boolean, default: false },
    youtubeReplyId: { type: String, required: false },
  },
  { _id: false },
);

const CommentMongooseSchema = new Schema<ICommentDocument>(
  {
    workspaceId: { type: String, required: true, index: true },
    channelId: { type: String, required: true, index: true },
    videoId: { type: String, required: false, index: true },
    youtubeCommentId: { type: String, required: true, trim: true },
    parentYoutubeCommentId: { type: String, required: false },
    text: { type: String, required: true, trim: true },
    author: { type: CommentAuthorMongooseSchema, required: true },
    likeCount: { type: Number, default: 0, min: 0 },
    category: {
      type: String,
      enum: Object.values(CommentCategory),
      default: CommentCategory.QUESTION,
      index: true,
    },
    sentimentScore: { type: Number, default: 0, min: -1, max: 1 },
    moderationStatus: {
      type: String,
      enum: Object.values(ModerationStatus),
      default: ModerationStatus.PENDING_APPROVAL,
      index: true,
    },
    draftReply: { type: CommentDraftReplyMongooseSchema, required: false },
    moderationNote: { type: String, required: false, maxlength: 500 },
    publishedAt: { type: Date, required: true, default: () => new Date() },
  },
  {
    timestamps: true,
    collection: 'comments',
  },
);

CommentMongooseSchema.plugin(toJSONPlugin);
CommentMongooseSchema.plugin(softDeletePlugin);
CommentMongooseSchema.index({ workspaceId: 1, moderationStatus: 1, publishedAt: -1 });
CommentMongooseSchema.index({ workspaceId: 1, channelId: 1, category: 1 });
CommentMongooseSchema.index(
  { workspaceId: 1, youtubeCommentId: 1 },
  { unique: true, partialFilterExpression: { isDeleted: false } },
);

export const CommentModel =
  (mongoose.models['Comment'] as mongoose.Model<ICommentDocument> | undefined) ??
  mongoose.model<ICommentDocument>('Comment', CommentMongooseSchema);
