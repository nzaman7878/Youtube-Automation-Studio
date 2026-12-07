import { z } from 'zod';

export const NotificationCategoryEnum = z.enum([
  'UPLOAD',
  'PUBLISH',
  'APPROVAL_GATE',
  'COMMENT',
  'QUOTA_ALERT',
  'WORKFLOW_FAILURE',
  'SYSTEM',
]);
export type NotificationCategory = z.infer<typeof NotificationCategoryEnum>;

export const NotificationSeverityEnum = z.enum([
  'INFO',
  'SUCCESS',
  'WARNING',
  'CRITICAL',
]);
export type NotificationSeverity = z.infer<typeof NotificationSeverityEnum>;

export const NotificationDigestFrequencyEnum = z.enum([
  'INSTANT',
  'DAILY',
  'WEEKLY',
]);
export type NotificationDigestFrequency = z.infer<
  typeof NotificationDigestFrequencyEnum
>;

export const CreateNotificationRequestSchema = z.object({
  workspaceId: z.string().trim().min(1).optional(),
  userId: z.string().trim().min(1).optional(),
  channelId: z.string().trim().min(1).optional(),
  category: NotificationCategoryEnum,
  severity: NotificationSeverityEnum.default('INFO'),
  title: z.string().trim().min(1, 'Title is required').max(160),
  message: z.string().trim().min(1, 'Message is required').max(1000),
  actionUrl: z.string().trim().max(300).optional(),
  deliverEmail: z.boolean().default(false),
  recipientEmail: z.string().email().optional(),
  metadata: z.record(z.unknown()).optional(),
});

export const ListNotificationsQuerySchema = z.object({
  category: NotificationCategoryEnum.optional(),
  severity: NotificationSeverityEnum.optional(),
  channelId: z.string().trim().min(1).optional(),
  unreadOnly: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .transform((v) => v === true || v === 'true')
    .optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(24),
});

export const UpdateNotificationPreferencesRequestSchema = z.object({
  inAppEnabled: z.boolean().optional(),
  emailEnabled: z.boolean().optional(),
  recipientEmail: z.string().email().optional(),
  digestFrequency: NotificationDigestFrequencyEnum.optional(),
});

export type CreateNotificationInput = z.infer<typeof CreateNotificationRequestSchema>;
export type ListNotificationsQueryInput = z.infer<
  typeof ListNotificationsQuerySchema
>;
export type UpdateNotificationPreferencesInput = z.infer<
  typeof UpdateNotificationPreferencesRequestSchema
>;
