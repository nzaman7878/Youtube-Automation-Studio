import { z } from 'zod';
import { SubscriptionTier } from './workspace.schema.js';

export const YOUTUBE_CHANNEL_ID_REGEX = /^UC[a-zA-Z0-9_-]{22}$/;

export const WORKSPACE_TIER_CHANNEL_LIMITS: Readonly<Record<SubscriptionTier, number>> = {
  [SubscriptionTier.STARTER]: 1,
  [SubscriptionTier.PRO]: 5,
  [SubscriptionTier.AGENCY]: 25,
  [SubscriptionTier.ENTERPRISE]: 100,
};

export function getWorkspaceChannelLimit(tier: SubscriptionTier): number {
  return WORKSPACE_TIER_CHANNEL_LIMITS[tier] ?? 1;
}

export const YOUTUBE_OAUTH_SCOPES = [
  'https://www.googleapis.com/auth/youtube.readonly',
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube.force-ssl',
  'https://www.googleapis.com/auth/yt-analytics.readonly',
] as const;

export const EncryptedTokenSchema = z.object({
  iv: z.string().min(16),
  ciphertext: z.string().min(1),
  tag: z.string().min(16),
  encryptedAt: z.date().default(() => new Date()),
});

export const ChannelMetadataSchema = z.object({
  title: z.string().min(1),
  description: z.string().default(''),
  customUrl: z.string().optional(),
  thumbnailUrl: z.string().url().optional(),
  subscriberCount: z.number().int().nonnegative().default(0),
  videoCount: z.number().int().nonnegative().default(0),
  viewCount: z.number().int().nonnegative().default(0),
  defaultLanguage: z.string().default('en'),
  country: z.string().optional(),
});

export const ChannelQuotaBudgetSchema = z.object({
  allocatedDailyUnits: z.number().int().positive().default(10000),
  usedTodayUnits: z.number().int().nonnegative().default(0),
  lastResetDatePst: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

export const ChannelSchema = z.object({
  id: z.string().uuid(),
  workspaceId: z.string().uuid(),
  youtubeChannelId: z.string().regex(YOUTUBE_CHANNEL_ID_REGEX, 'Invalid YouTube Channel ID format (must start with UC and be 24 characters)'),
  metadata: ChannelMetadataSchema,
  quotaBudget: ChannelQuotaBudgetSchema,
  credentials: z.object({
    accessTokenEncrypted: EncryptedTokenSchema,
    refreshTokenEncrypted: EncryptedTokenSchema,
    tokenExpiresAt: z.date(),
    scopes: z.array(z.string()).min(1),
  }),
  syncStatus: z.enum(['SYNCING', 'IDLE', 'ERROR']).default('IDLE'),
  lastSyncedAt: z.date().optional(),
  isActive: z.boolean().default(true),
  isDefault: z.boolean().default(false),
  isDeleted: z.boolean().default(false),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export const ConnectChannelSchema = z.object({
  workspaceId: z.string().uuid(),
  code: z.string().min(1),
  redirectUri: z.string().url(),
});

export const InitiateYouTubeOAuthSchema = z.object({
  redirectUri: z.string().url().optional(),
});

export const YouTubeOAuthCallbackQuerySchema = z.object({
  code: z.string().min(1).optional(),
  state: z.string().min(1).optional(),
  error: z.string().min(1).optional(),
  error_description: z.string().optional(),
});

export const YouTubeOAuthExchangeSchema = z.object({
  code: z.string().min(1),
  state: z.string().min(1),
});

export const UpdateChannelSettingsSchema = z
  .object({
    isActive: z.boolean().optional(),
    defaultLanguage: z.string().trim().min(2).max(12).optional(),
    allocatedDailyUnits: z.number().int().min(100).max(1_000_000).optional(),
  })
  .refine(
    (data) =>
      data.isActive !== undefined ||
      data.defaultLanguage !== undefined ||
      data.allocatedDailyUnits !== undefined,
    { message: 'At least one channel setting field must be provided' },
  );

export const ListWorkspaceChannelsQuerySchema = z.object({
  includeInactive: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});

export const SyncChannelRequestSchema = z.object({
  includeUploads: z.boolean().default(true),
  maxPages: z.number().int().min(1).max(20).default(5),
  maxResults: z.number().int().min(1).max(50).default(50),
  pageToken: z.string().min(1).optional(),
});

export const ListUploadsPlaylistQuerySchema = z.object({
  maxResults: z.coerce.number().int().min(1).max(50).default(25),
  pageToken: z.string().min(1).optional(),
});

export type Channel = z.infer<typeof ChannelSchema>;
export type ChannelMetadata = z.infer<typeof ChannelMetadataSchema>;
export type ChannelQuotaBudget = z.infer<typeof ChannelQuotaBudgetSchema>;
export type EncryptedToken = z.infer<typeof EncryptedTokenSchema>;
export type ConnectChannelInput = z.infer<typeof ConnectChannelSchema>;
export type InitiateYouTubeOAuthInput = z.infer<typeof InitiateYouTubeOAuthSchema>;
export type YouTubeOAuthCallbackQuery = z.infer<typeof YouTubeOAuthCallbackQuerySchema>;
export type YouTubeOAuthExchangeInput = z.infer<typeof YouTubeOAuthExchangeSchema>;
export type UpdateChannelSettingsInput = z.infer<typeof UpdateChannelSettingsSchema>;
export type ListWorkspaceChannelsQuery = z.infer<typeof ListWorkspaceChannelsQuerySchema>;
export type SyncChannelInput = z.infer<typeof SyncChannelRequestSchema>;
export type ListUploadsPlaylistQuery = z.infer<typeof ListUploadsPlaylistQuerySchema>;
