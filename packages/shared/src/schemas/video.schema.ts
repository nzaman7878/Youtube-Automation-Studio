import { z } from 'zod';

export const YOUTUBE_VIDEO_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;

export enum VideoPipelineStatus {
  IDEA = 'IDEA',
  RESEARCH = 'RESEARCH',
  SCRIPTING = 'SCRIPTING',
  ASSET_PREPARATION = 'ASSET_PREPARATION',
  SEO_REVIEW = 'SEO_REVIEW',
  SCHEDULED = 'SCHEDULED',
  PUBLISHED = 'PUBLISHED',
  FAILED = 'FAILED',
}

export enum PrivacyStatus {
  PUBLIC = 'public',
  PRIVATE = 'private',
  UNLISTED = 'unlisted',
}

export const VideoPipelineStatusSchema = z.nativeEnum(VideoPipelineStatus);
export const PrivacyStatusSchema = z.nativeEnum(PrivacyStatus);

export const VideoMetadataSchema = z.object({
  title: z
    .string()
    .min(1, 'Title cannot be empty')
    .max(100, 'YouTube video title cannot exceed 100 characters'),
  description: z
    .string()
    .max(5000, 'YouTube video description cannot exceed 5000 characters')
    .default(''),
  tags: z
    .array(z.string().min(1).max(100))
    .default([])
    .refine(
      (tags) => tags.join(',').length <= 500,
      'Total character count of video tags joined with commas must not exceed 500 characters',
    ),
  categoryId: z.string().default('27'), // 27 = Education
  privacyStatus: PrivacyStatusSchema.default(PrivacyStatus.PRIVATE),
  scheduledPublishTime: z.date().optional(),
  playlistIds: z.array(z.string()).default([]),
});

export const VideoAssetsSchema = z.object({
  thumbnailUrl: z.string().url().optional(),
  thumbnailStorageKey: z.string().optional(),
  videoStorageKey: z.string().optional(),
  durationSeconds: z.number().nonnegative().optional(),
  resolution: z.string().optional(),
  srtStorageKey: z.string().optional(),
});

export const VideoStatisticsSchema = z.object({
  viewCount: z.number().int().nonnegative().default(0),
  likeCount: z.number().int().nonnegative().default(0),
  commentCount: z.number().int().nonnegative().default(0),
});

export const VideoSchema = z.object({
  id: z.string().uuid(),
  workspaceId: z.string().uuid(),
  channelId: z.string().uuid(),
  youtubeVideoId: z.string().regex(YOUTUBE_VIDEO_ID_REGEX).optional(),
  status: VideoPipelineStatusSchema.default(VideoPipelineStatus.IDEA),
  metadata: VideoMetadataSchema,
  assets: VideoAssetsSchema.default({}),
  statistics: VideoStatisticsSchema.default({
    viewCount: 0,
    likeCount: 0,
    commentCount: 0,
  }),
  uploadProgressPercent: z.number().min(0).max(100).default(0),
  activeABTestId: z.string().uuid().optional(),
  publishedAt: z.date().optional(),
  etag: z.string().optional(),
  lastSyncedAt: z.date().optional(),
  isDeleted: z.boolean().default(false),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export const CreateVideoDraftSchema = z.object({
  workspaceId: z.string().uuid(),
  channelId: z.string().uuid(),
  title: z.string().min(1).max(100),
  description: z.string().max(5000).optional(),
  status: VideoPipelineStatusSchema.optional(),
});

export const UpdateVideoMetadataSchema = VideoMetadataSchema.partial();

export const SyncVideosRequestSchema = z.object({
  workspaceId: z.string().trim().min(1).optional(),
  channelId: z.string().trim().min(1, 'Channel ID is required'),
  videoIds: z
    .array(z.string().regex(YOUTUBE_VIDEO_ID_REGEX, 'Invalid YouTube video ID'))
    .max(250)
    .optional(),
  maxPages: z.coerce.number().int().min(1).max(20).optional(),
  maxResultsPerPage: z.coerce.number().int().min(1).max(50).optional(),
});

export const ListVideosQuerySchema = z.object({
  channelId: z.string().trim().min(1).optional(),
  status: VideoPipelineStatusSchema.optional(),
  privacyStatus: PrivacyStatusSchema.optional(),
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const GetVideoQuerySchema = z.object({
  refresh: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .transform((v) => v === true || v === 'true')
    .optional(),
});

export const ResumableUploadStatusEnum = z.enum([
  'INITIATED',
  'UPLOADING',
  'COMPLETED',
  'FAILED',
]);

export const ResumableUploadStateSchema = z.object({
  sessionUri: z.string().url().optional(),
  totalBytes: z.number().int().positive(),
  uploadedBytes: z.number().int().nonnegative().default(0),
  chunkSizeBytes: z.number().int().positive().default(8 * 1024 * 1024),
  mimeType: z.string().min(1),
  status: ResumableUploadStatusEnum,
  initiatedAt: z.date(),
  completedAt: z.date().optional(),
  lastError: z.string().optional(),
});

export const InitiateResumableUploadRequestSchema = z
  .object({
    workspaceId: z.string().trim().min(1).optional(),
    channelId: z.string().trim().min(1).optional(),
    videoId: z.string().trim().min(1).optional(),
    title: z
      .string()
      .trim()
      .min(1, 'Title cannot be empty')
      .max(100, 'YouTube video title cannot exceed 100 characters')
      .optional(),
    description: z
      .string()
      .max(5000, 'YouTube video description cannot exceed 5000 characters')
      .optional(),
    tags: z
      .array(z.string().min(1).max(100))
      .optional()
      .refine(
        (tags) => !tags || tags.join(',').length <= 500,
        'Total character count of video tags joined with commas must not exceed 500 characters',
      ),
    categoryId: z.string().optional(),
    privacyStatus: PrivacyStatusSchema.optional(),
    scheduledPublishTime: z.coerce.date().optional(),
    mimeType: z
      .string()
      .trim()
      .regex(/^video\/[a-z0-9.+-]+$/i, 'mimeType must be a valid video/* MIME type'),
    totalBytes: z.coerce
      .number()
      .int()
      .positive('totalBytes must be positive')
      .max(256 * 1024 * 1024 * 1024, 'Video exceeds YouTube 256 GB limit'),
    chunkSizeBytes: z.coerce.number().int().positive().optional(),
    notifySubscribers: z.boolean().default(true),
    madeForKids: z.boolean().default(false),
  })
  .refine((data) => Boolean(data.videoId || (data.channelId && data.title)), {
    message: 'Either videoId or both channelId and title are required',
  });

export const UploadChunkQuerySchema = z.object({
  offset: z.coerce.number().int().nonnegative().optional(),
});

export const PatchVideoMetadataRequestSchema = z
  .object({
    workspaceId: z.string().trim().min(1).optional(),
    title: z
      .string()
      .trim()
      .min(1, 'Title cannot be empty')
      .max(100, 'YouTube video title cannot exceed 100 characters')
      .optional(),
    description: z
      .string()
      .max(5000, 'YouTube video description cannot exceed 5000 characters')
      .optional(),
    tags: z
      .array(z.string().trim().min(1, 'Tags cannot be empty strings').max(100))
      .optional()
      .refine(
        (tags) => !tags || tags.join(',').length <= 500,
        'Total character count of video tags joined with commas must not exceed 500 characters',
      ),
    categoryId: z
      .string()
      .trim()
      .regex(/^\d+$/, 'YouTube categoryId must be a numeric category ID')
      .optional(),
    defaultLanguage: z.string().trim().min(2).max(12).optional(),
    defaultAudioLanguage: z.string().trim().min(2).max(12).optional(),
    privacyStatus: PrivacyStatusSchema.optional(),
    syncToYouTube: z.boolean().default(true),
  })
  .refine(
    (data) =>
      data.title !== undefined ||
      data.description !== undefined ||
      data.tags !== undefined ||
      data.categoryId !== undefined ||
      data.defaultLanguage !== undefined ||
      data.defaultAudioLanguage !== undefined ||
      data.privacyStatus !== undefined,
    { message: 'At least one metadata field must be provided' },
  );

export const ListVideoCategoriesQuerySchema = z.object({
  channelId: z.string().trim().min(1, 'Channel ID is required'),
  regionCode: z
    .string()
    .trim()
    .length(2, 'regionCode must be an ISO 3166-1 alpha-2 country code')
    .transform((v) => v.toUpperCase())
    .default('US'),
  hl: z.string().trim().min(2).max(12).default('en'),
});

export const YOUTUBE_THUMBNAIL_MAX_BYTES = 2 * 1024 * 1024; // 2 MiB YouTube limit

export const ThumbnailMimeTypeSchema = z.enum(['image/jpeg', 'image/png']);

export const UploadThumbnailJsonSchema = z.object({
  workspaceId: z.string().trim().min(1).optional(),
  dataBase64: z.string().min(1, 'Thumbnail image data is required'),
  mimeType: ThumbnailMimeTypeSchema.optional(),
  thumbnailStorageKey: z.string().trim().min(1).optional(),
  syncToYouTube: z.boolean().default(true),
});

export const ScheduleVideoPublishRequestSchema = z.object({
  workspaceId: z.string().trim().min(1).optional(),
  scheduledPublishTime: z.coerce.date(),
  syncToYouTube: z.boolean().default(true),
});

export const PublishVideoNowRequestSchema = z.object({
  workspaceId: z.string().trim().min(1).optional(),
  privacyStatus: z.enum([PrivacyStatus.PUBLIC, PrivacyStatus.UNLISTED]).default(PrivacyStatus.PUBLIC),
});

export const ListScheduledVideosQuerySchema = z.object({
  channelId: z.string().trim().min(1).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const DispatchDueSchedulesRequestSchema = z.object({
  workspaceId: z.string().trim().min(1).optional(),
  channelId: z.string().trim().min(1).optional(),
  asOf: z.coerce.date().optional(),
});

export const CreatePipelineVideoCardSchema = z.object({
  workspaceId: z.string().trim().min(1).optional(),
  channelId: z.string().trim().min(1, 'Channel ID is required'),
  title: z.string().trim().min(1, 'Title cannot be empty').max(100),
  description: z.string().max(5000).optional(),
  tags: z.array(z.string().trim().min(1).max(100)).max(25).optional(),
  status: VideoPipelineStatusSchema.default(VideoPipelineStatus.IDEA),
  privacyStatus: PrivacyStatusSchema.default(PrivacyStatus.PRIVATE),
});

export const TransitionVideoStageSchema = z.object({
  workspaceId: z.string().trim().min(1).optional(),
  status: VideoPipelineStatusSchema,
  note: z.string().trim().max(300).optional(),
});

export const VideoScriptSectionInputSchema = z.object({
  heading: z.string().trim().min(1).max(160),
  timestampStart: z.string().trim().max(24).optional(),
  spokenScript: z.string().trim().min(1).max(12000),
  retentionAnchor: z.string().trim().max(400).optional(),
  visualCue: z.string().trim().max(400).optional(),
});

export const SaveVideoScriptRequestSchema = z.object({
  workspaceId: z.string().trim().min(1).optional(),
  openingHook: z.string().trim().min(1, 'Opening hook cannot be empty').max(800),
  hookVisualDirection: z.string().trim().max(400).optional(),
  sections: z.array(VideoScriptSectionInputSchema).min(1).max(40),
  closingCta: z.string().trim().min(1, 'Closing CTA cannot be empty').max(1000),
  ctaType: z
    .enum(['SUBSCRIBE', 'COMMENT', 'LEAD_MAGNET', 'NEXT_VIDEO', 'PRODUCT', 'CUSTOM'])
    .default('NEXT_VIDEO'),
  bRollNotes: z.array(z.string().trim().min(1).max(400)).default([]),
  pacingNotes: z.string().trim().max(500).optional(),
  sourceAgentRunId: z.string().trim().min(1).optional(),
  advanceToScripting: z.boolean().default(false),
});

export function estimateScriptMetrics(params: {
  openingHook: string;
  sections: readonly { spokenScript: string }[];
  closingCta: string;
}): { wordCount: number; estimatedDurationSeconds: number } {
  const combined = [
    params.openingHook,
    ...params.sections.map((s) => s.spokenScript),
    params.closingCta,
  ]
    .join(' ')
    .trim();
  const wordCount = combined ? combined.split(/\s+/).filter(Boolean).length : 0;
  const estimatedDurationSeconds =
    wordCount > 0 ? Math.max(10, Math.round((wordCount / 150) * 60)) : 0;
  return { wordCount, estimatedDurationSeconds };
}

export type Video = z.infer<typeof VideoSchema>;
export type VideoMetadata = z.infer<typeof VideoMetadataSchema>;
export type VideoAssets = z.infer<typeof VideoAssetsSchema>;
export type VideoStatistics = z.infer<typeof VideoStatisticsSchema>;
export type ResumableUploadState = z.infer<typeof ResumableUploadStateSchema>;
export type CreateVideoDraftInput = z.infer<typeof CreateVideoDraftSchema>;
export type UpdateVideoMetadataInput = z.infer<typeof UpdateVideoMetadataSchema>;
export type SyncVideosRequestInput = z.infer<typeof SyncVideosRequestSchema>;
export type ListVideosQueryInput = z.infer<typeof ListVideosQuerySchema>;
export type GetVideoQueryInput = z.infer<typeof GetVideoQuerySchema>;
export type InitiateResumableUploadInput = z.infer<typeof InitiateResumableUploadRequestSchema>;
export type UploadChunkQueryInput = z.infer<typeof UploadChunkQuerySchema>;
export type PatchVideoMetadataInput = z.infer<typeof PatchVideoMetadataRequestSchema>;
export type ListVideoCategoriesQueryInput = z.infer<typeof ListVideoCategoriesQuerySchema>;
export type ThumbnailMimeType = z.infer<typeof ThumbnailMimeTypeSchema>;
export type UploadThumbnailJsonInput = z.infer<typeof UploadThumbnailJsonSchema>;
export type ScheduleVideoPublishInput = z.infer<typeof ScheduleVideoPublishRequestSchema>;
export type PublishVideoNowInput = z.infer<typeof PublishVideoNowRequestSchema>;
export type ListScheduledVideosQueryInput = z.infer<typeof ListScheduledVideosQuerySchema>;
export type DispatchDueSchedulesInput = z.infer<typeof DispatchDueSchedulesRequestSchema>;
export type CreatePipelineVideoCardInput = z.infer<typeof CreatePipelineVideoCardSchema>;
export type TransitionVideoStageInput = z.infer<typeof TransitionVideoStageSchema>;
export type VideoScriptSectionInput = z.infer<typeof VideoScriptSectionInputSchema>;
export type SaveVideoScriptInput = z.infer<typeof SaveVideoScriptRequestSchema>;
