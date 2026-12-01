import { z } from 'zod';
import { PrivacyStatus, PrivacyStatusSchema, YOUTUBE_VIDEO_ID_REGEX } from './video.schema.js';

export const YOUTUBE_PLAYLIST_ID_REGEX = /^[a-zA-Z0-9_-]{2,128}$/;

export const PlaylistItemEntrySchema = z.object({
  playlistItemId: z.string().min(1),
  youtubeVideoId: z.string().regex(YOUTUBE_VIDEO_ID_REGEX),
  title: z.string().max(150).optional(),
  position: z.number().int().nonnegative(),
  publishedAt: z.date().optional(),
  thumbnailUrl: z.string().url().optional(),
});

export const PlaylistSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  channelId: z.string(),
  youtubePlaylistId: z.string().regex(YOUTUBE_PLAYLIST_ID_REGEX),
  title: z
    .string()
    .trim()
    .min(1, 'Playlist title cannot be empty')
    .max(150, 'YouTube playlist title cannot exceed 150 characters'),
  description: z
    .string()
    .max(5000, 'YouTube playlist description cannot exceed 5000 characters')
    .default(''),
  privacyStatus: PrivacyStatusSchema.default(PrivacyStatus.PRIVATE),
  itemCount: z.number().int().nonnegative().default(0),
  thumbnailUrl: z.string().url().optional(),
  items: z.array(PlaylistItemEntrySchema).default([]),
  publishedAt: z.date().optional(),
  etag: z.string().optional(),
  lastSyncedAt: z.date().optional(),
  isDeleted: z.boolean().default(false),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export const SyncPlaylistsRequestSchema = z.object({
  workspaceId: z.string().trim().min(1).optional(),
  channelId: z.string().trim().min(1, 'Channel ID is required'),
  includeItems: z.boolean().default(true),
  maxPages: z.coerce.number().int().min(1).max(20).optional(),
  maxResultsPerPage: z.coerce.number().int().min(1).max(50).optional(),
});

export const ListPlaylistsQuerySchema = z.object({
  channelId: z.string().trim().min(1).optional(),
  privacyStatus: PrivacyStatusSchema.optional(),
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const CreatePlaylistRequestSchema = z.object({
  workspaceId: z.string().trim().min(1).optional(),
  channelId: z.string().trim().min(1, 'Channel ID is required'),
  title: z
    .string()
    .trim()
    .min(1, 'Playlist title is required')
    .max(150, 'YouTube playlist title cannot exceed 150 characters'),
  description: z
    .string()
    .max(5000, 'YouTube playlist description cannot exceed 5000 characters')
    .default(''),
  privacyStatus: PrivacyStatusSchema.default(PrivacyStatus.PRIVATE),
  defaultLanguage: z.string().trim().min(2).max(12).optional(),
});

export const UpdatePlaylistRequestSchema = z
  .object({
    workspaceId: z.string().trim().min(1).optional(),
    title: z
      .string()
      .trim()
      .min(1, 'Playlist title cannot be empty')
      .max(150, 'YouTube playlist title cannot exceed 150 characters')
      .optional(),
    description: z
      .string()
      .max(5000, 'YouTube playlist description cannot exceed 5000 characters')
      .optional(),
    privacyStatus: PrivacyStatusSchema.optional(),
  })
  .refine(
    (data) =>
      data.title !== undefined ||
      data.description !== undefined ||
      data.privacyStatus !== undefined,
    { message: 'At least one playlist field must be provided' },
  );

export const AddPlaylistItemRequestSchema = z
  .object({
    workspaceId: z.string().trim().min(1).optional(),
    youtubeVideoId: z
      .string()
      .regex(YOUTUBE_VIDEO_ID_REGEX, 'Invalid YouTube Video ID format')
      .optional(),
    videoId: z.string().trim().min(1).optional(),
    position: z.coerce.number().int().nonnegative().optional(),
  })
  .refine((data) => Boolean(data.youtubeVideoId || data.videoId), {
    message: 'Either youtubeVideoId or local videoId must be provided',
  });

export const ReorderPlaylistItemRequestSchema = z.object({
  workspaceId: z.string().trim().min(1).optional(),
  position: z.coerce.number().int().nonnegative(),
});

export type Playlist = z.infer<typeof PlaylistSchema>;
export type PlaylistItemEntry = z.infer<typeof PlaylistItemEntrySchema>;
export type SyncPlaylistsRequestInput = z.infer<typeof SyncPlaylistsRequestSchema>;
export type ListPlaylistsQueryInput = z.infer<typeof ListPlaylistsQuerySchema>;
export type CreatePlaylistRequestInput = z.infer<typeof CreatePlaylistRequestSchema>;
export type UpdatePlaylistRequestInput = z.infer<typeof UpdatePlaylistRequestSchema>;
export type AddPlaylistItemRequestInput = z.infer<typeof AddPlaylistItemRequestSchema>;
export type ReorderPlaylistItemRequestInput = z.infer<typeof ReorderPlaylistItemRequestSchema>;
