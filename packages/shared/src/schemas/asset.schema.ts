import { z } from 'zod';
import { YOUTUBE_THUMBNAIL_MAX_BYTES } from './video.schema.js';

export const MediaAssetKindEnum = z.enum([
  'THUMBNAIL',
  'VIDEO_FILE',
  'CAPTIONS_SRT',
  'B_ROLL_CLIP',
  'AUDIO_TRACK',
]);

export type MediaAssetKind = z.infer<typeof MediaAssetKindEnum>;

export const MAX_VIDEO_ASSET_BYTES = 256 * 1024 * 1024 * 1024;
export const MAX_CAPTIONS_ASSET_BYTES = 10 * 1024 * 1024;

export const CreateMediaAssetRequestSchema = z.object({
  workspaceId: z.string().trim().min(1).optional(),
  channelId: z.string().trim().min(1).optional(),
  videoId: z.string().trim().min(1).optional(),
  kind: MediaAssetKindEnum,
  filename: z.string().trim().min(1, 'filename is required').max(200),
  mimeType: z.string().trim().min(3, 'mimeType is required').max(120),
  sizeBytes: z.coerce.number().int().positive('sizeBytes must be positive'),
  storageKey: z.string().trim().min(1).max(300).optional(),
  publicUrl: z.string().url().optional(),
  width: z.coerce.number().int().positive().optional(),
  height: z.coerce.number().int().positive().optional(),
  durationSeconds: z.coerce.number().nonnegative().optional(),
  tags: z.array(z.string().trim().min(1).max(60)).max(20).default([]),
});

export const ListMediaAssetsQuerySchema = z.object({
  channelId: z.string().trim().min(1).optional(),
  videoId: z.string().trim().min(1).optional(),
  kind: MediaAssetKindEnum.optional(),
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(24),
});

export const AttachAssetToVideoRequestSchema = z.object({
  videoId: z.string().trim().min(1, 'videoId is required'),
});

export function validateAssetConstraints(input: {
  kind: MediaAssetKind;
  mimeType: string;
  sizeBytes: number;
}): { valid: boolean; reason?: string } {
  const mime = input.mimeType.trim().toLowerCase();

  if (input.kind === 'THUMBNAIL') {
    if (mime !== 'image/png' && mime !== 'image/jpeg') {
      return {
        valid: false,
        reason: 'Thumbnail assets must use image/png or image/jpeg MIME type',
      };
    }
    if (input.sizeBytes > YOUTUBE_THUMBNAIL_MAX_BYTES) {
      return {
        valid: false,
        reason: `Thumbnail assets cannot exceed ${YOUTUBE_THUMBNAIL_MAX_BYTES} bytes (2 MiB YouTube limit)`,
      };
    }
  } else if (input.kind === 'VIDEO_FILE') {
    if (!mime.startsWith('video/') && mime !== 'application/octet-stream') {
      return {
        valid: false,
        reason: 'Video file assets must use a video/* or application/octet-stream MIME type',
      };
    }
    if (input.sizeBytes > MAX_VIDEO_ASSET_BYTES) {
      return {
        valid: false,
        reason: 'Video file exceeds YouTube 256 GB limit',
      };
    }
  } else if (input.kind === 'CAPTIONS_SRT') {
    if (input.sizeBytes > MAX_CAPTIONS_ASSET_BYTES) {
      return {
        valid: false,
        reason: 'Captions/SRT asset exceeds 10 MiB limit',
      };
    }
  }

  return { valid: true };
}

export type CreateMediaAssetInput = z.infer<typeof CreateMediaAssetRequestSchema>;
export type ListMediaAssetsQueryInput = z.infer<typeof ListMediaAssetsQuerySchema>;
export type AttachAssetToVideoInput = z.infer<typeof AttachAssetToVideoRequestSchema>;
