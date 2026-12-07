import { z } from 'zod';

export const CompetitorStatusEnum = z.enum(['ACTIVE', 'PAUSED']);
export type CompetitorStatus = z.infer<typeof CompetitorStatusEnum>;

export const CompetitorRecentVideoSchema = z.object({
  youtubeVideoId: z.string().trim().min(1),
  title: z.string().trim().min(1).max(160),
  publishedAt: z.coerce.date(),
  views: z.coerce.number().int().nonnegative(),
  likes: z.coerce.number().int().nonnegative().default(0),
  comments: z.coerce.number().int().nonnegative().default(0),
  durationSeconds: z.coerce.number().int().positive().default(480),
  viewsPerHour: z.coerce.number().nonnegative().default(0),
});

export const CreateCompetitorRequestSchema = z.object({
  workspaceId: z.string().trim().min(1).optional(),
  channelId: z.string().trim().min(1).optional(),
  youtubeChannelId: z
    .string()
    .trim()
    .min(3, 'YouTube channel ID is required')
    .max(64),
  title: z.string().trim().min(1, 'Channel title is required').max(120),
  handle: z.string().trim().max(60).optional(),
  nicheTags: z.array(z.string().trim().min(1).max(50)).max(20).default([]),
  subscriberCount: z.coerce.number().int().nonnegative().default(0),
  totalViews: z.coerce.number().int().nonnegative().default(0),
  videoCount: z.coerce.number().int().nonnegative().default(0),
  avgViewsPerVideo: z.coerce.number().nonnegative().optional(),
  uploadCadencePerWeek: z.coerce.number().nonnegative().default(1),
  recentVideos: z.array(CompetitorRecentVideoSchema).max(20).default([]),
});

export const ListCompetitorsQuerySchema = z.object({
  channelId: z.string().trim().min(1).optional(),
  status: CompetitorStatusEnum.optional(),
  nicheTag: z.string().trim().max(50).optional(),
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(24),
});

export const SyncCompetitorRequestSchema = z.object({
  status: CompetitorStatusEnum.optional(),
  subscriberCount: z.coerce.number().int().nonnegative().optional(),
  totalViews: z.coerce.number().int().nonnegative().optional(),
  videoCount: z.coerce.number().int().nonnegative().optional(),
  uploadCadencePerWeek: z.coerce.number().nonnegative().optional(),
  recentVideos: z.array(CompetitorRecentVideoSchema).max(20).optional(),
});

export function computeCompetitorVideoVelocity(params: {
  views: number;
  publishedAt: Date | string;
  now?: Date;
}): number {
  const pubMs =
    params.publishedAt instanceof Date
      ? params.publishedAt.getTime()
      : Date.parse(params.publishedAt);
  const nowMs = (params.now ?? new Date()).getTime();
  const hoursElapsed = Math.max(1, (nowMs - pubMs) / 3_600_000);
  return Number((params.views / hoursElapsed).toFixed(1));
}

export type CompetitorRecentVideo = z.infer<typeof CompetitorRecentVideoSchema>;
export type CreateCompetitorInput = z.infer<typeof CreateCompetitorRequestSchema>;
export type ListCompetitorsQueryInput = z.infer<typeof ListCompetitorsQuerySchema>;
export type SyncCompetitorInput = z.infer<typeof SyncCompetitorRequestSchema>;
