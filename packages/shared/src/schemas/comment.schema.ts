import { z } from 'zod';

export enum CommentCategory {
  PRAISE = 'PRAISE',
  QUESTION = 'QUESTION',
  IDEA = 'IDEA',
  CRITIQUE = 'CRITIQUE',
  SPAM = 'SPAM',
  ABUSE = 'ABUSE',
}

export enum ModerationStatus {
  PENDING_APPROVAL = 'PENDING_APPROVAL',
  APPROVED = 'APPROVED',
  REJECTED = 'REJECTED',
  REPLIED = 'REPLIED',
}

export const CommentCategorySchema = z.nativeEnum(CommentCategory);
export const ModerationStatusSchema = z.nativeEnum(ModerationStatus);

export const CommentAuthorSchema = z.object({
  displayName: z.string(),
  channelId: z.string(),
  profileImageUrl: z.string().url().optional(),
  isChannelOwner: z.boolean().default(false),
});

export const CommentDraftReplySchema = z.object({
  replyText: z.string().min(1).max(500),
  generatedByAgent: z.string(),
  generatedAt: z.date(),
  approvedByUserId: z.string().uuid().optional(),
  approvedAt: z.date().optional(),
  publishedToYouTube: z.boolean().default(false),
  youtubeReplyId: z.string().optional(),
});

export const CommentSchema = z.object({
  id: z.string().uuid(),
  workspaceId: z.string().uuid(),
  channelId: z.string().uuid(),
  videoId: z.string().uuid(),
  youtubeCommentId: z.string().min(1),
  parentYoutubeCommentId: z.string().optional(),
  text: z.string(),
  author: CommentAuthorSchema,
  likeCount: z.number().int().nonnegative().default(0),
  category: CommentCategorySchema.default(CommentCategory.QUESTION),
  sentimentScore: z.number().min(-1).max(1).default(0),
  moderationStatus: ModerationStatusSchema.default(ModerationStatus.PENDING_APPROVAL),
  draftReply: CommentDraftReplySchema.optional(),
  publishedAt: z.date(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export const CreateOrIngestCommentRequestSchema = z.object({
  workspaceId: z.string().trim().min(1).optional(),
  channelId: z.string().trim().min(1, 'channelId is required'),
  videoId: z.string().trim().min(1).optional(),
  youtubeCommentId: z.string().trim().min(1, 'youtubeCommentId is required'),
  parentYoutubeCommentId: z.string().trim().min(1).optional(),
  text: z.string().trim().min(1, 'Comment text is required').max(10000),
  author: z.object({
    displayName: z.string().trim().min(1),
    channelId: z.string().trim().min(1),
    profileImageUrl: z.string().url().optional(),
    isChannelOwner: z.boolean().default(false),
  }),
  likeCount: z.coerce.number().int().nonnegative().default(0),
  category: CommentCategorySchema.default(CommentCategory.QUESTION),
  sentimentScore: z.coerce.number().min(-1).max(1).default(0),
  moderationStatus: ModerationStatusSchema.default(ModerationStatus.PENDING_APPROVAL),
  publishedAt: z.coerce.date().default(() => new Date()),
});

export const ListCommentsQuerySchema = z.object({
  channelId: z.string().trim().min(1).optional(),
  videoId: z.string().trim().min(1).optional(),
  moderationStatus: ModerationStatusSchema.optional(),
  category: CommentCategorySchema.optional(),
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(24),
});

export const ModerateCommentRequestSchema = z.object({
  decision: z.enum(['APPROVE', 'REJECT']),
  category: CommentCategorySchema.optional(),
  note: z.string().trim().max(500).optional(),
});

export const SaveCommentReplyRequestSchema = z.object({
  replyText: z.string().trim().min(1, 'replyText is required').max(500, 'Reply cannot exceed 500 characters'),
  publishNow: z.boolean().default(false),
  generatedByAgent: z.string().trim().min(1).max(80).optional(),
});

export type Comment = z.infer<typeof CommentSchema>;
export type CommentAuthor = z.infer<typeof CommentAuthorSchema>;
export type CommentDraftReply = z.infer<typeof CommentDraftReplySchema>;
export type CreateOrIngestCommentInput = z.infer<typeof CreateOrIngestCommentRequestSchema>;
export type ListCommentsQueryInput = z.infer<typeof ListCommentsQuerySchema>;
export type ModerateCommentInput = z.infer<typeof ModerateCommentRequestSchema>;
export type SaveCommentReplyInput = z.infer<typeof SaveCommentReplyRequestSchema>;
