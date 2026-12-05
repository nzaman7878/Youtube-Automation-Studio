import { z } from 'zod';

export const N8N_WEBHOOK_HEADERS = {
  SIGNATURE: 'x-yt-studio-signature',
  TIMESTAMP: 'x-yt-studio-timestamp',
  EVENT_ID: 'x-yt-studio-event-id',
  DELIVERY_ID: 'x-yt-studio-delivery-id',
  WORKSPACE_ID: 'x-yt-studio-workspace-id',
} as const;

export const DEFAULT_WEBHOOK_REPLAY_WINDOW_MS = 300_000;

export const WebhookEventTypeSchema = z.enum([
  'video.drafted',
  'video.scheduled',
  'video.upload_started',
  'video.upload_progress',
  'video.published',
  'video.failed',
  'comment.received',
  'comment.flagged',
  'comment.replied',
  'quota.warning',
  'quota.circuit_breaker',
  'ab_test.concluded',
  'job.dead_lettered',
  'agent.run_completed',
  'agent.approval_required',
]);

export const N8nWebhookPayloadSchema = z.object({
  eventId: z.string().uuid(),
  eventType: WebhookEventTypeSchema,
  workspaceId: z.string().trim().min(1),
  channelId: z.string().trim().min(1).optional(),
  data: z.record(z.unknown()),
  timestamp: z.string().datetime(),
  signature: z.string().min(1),
});

export const N8nInboundActionEnum = z.enum([
  'TRIGGER_AGENT',
  'INGEST_TREND_TOPIC',
  'SYNC_CHANNEL',
  'SCHEDULE_DRAFT',
  'NOTIFY_WORKSPACE',
]);

export const N8nInboundWebhookRequestSchema = z.object({
  eventId: z.string().uuid(),
  action: N8nInboundActionEnum,
  workspaceId: z.string().trim().min(1),
  channelId: z.string().trim().min(1).optional(),
  videoId: z.string().trim().min(1).optional(),
  workflowId: z.string().trim().min(1).max(120).optional(),
  executionId: z.string().trim().min(1).max(120).optional(),
  timestamp: z.string().datetime(),
  payload: z.record(z.unknown()).default({}),
});

export const WebhookDeliveryDirectionEnum = z.enum(['OUTBOUND', 'INBOUND']);
export const WebhookDeliveryStatusEnum = z.enum([
  'PENDING',
  'DELIVERED',
  'PROCESSED',
  'FAILED',
  'REJECTED',
]);

export const DispatchN8nWebhookRequestSchema = z.object({
  eventType: WebhookEventTypeSchema,
  channelId: z.string().trim().min(1).optional(),
  webhookPath: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .regex(/^[a-zA-Z0-9/_-]+$/, 'webhookPath must be a clean relative path')
    .default('webhook/yt-studio-events'),
  data: z.record(z.unknown()).default({}),
});

export const ListWebhookDeliveriesQuerySchema = z.object({
  direction: WebhookDeliveryDirectionEnum.optional(),
  status: WebhookDeliveryStatusEnum.optional(),
  eventType: z.string().trim().min(1).max(80).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type WebhookEventType = z.infer<typeof WebhookEventTypeSchema>;
export type N8nWebhookPayload = z.infer<typeof N8nWebhookPayloadSchema>;
export type N8nInboundAction = z.infer<typeof N8nInboundActionEnum>;
export type N8nInboundWebhookRequestInput = z.infer<typeof N8nInboundWebhookRequestSchema>;
export type WebhookDeliveryDirection = z.infer<typeof WebhookDeliveryDirectionEnum>;
export type WebhookDeliveryStatus = z.infer<typeof WebhookDeliveryStatusEnum>;
export type DispatchN8nWebhookRequestInput = z.infer<typeof DispatchN8nWebhookRequestSchema>;
export type ListWebhookDeliveriesQueryInput = z.infer<typeof ListWebhookDeliveriesQuerySchema>;
