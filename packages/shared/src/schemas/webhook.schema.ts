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
  'schedule.triggered',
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

export const CreateN8nTriggerSubscriptionSchema = z.object({
  name: z.string().trim().min(2, 'Trigger name must be at least 2 characters').max(120),
  channelId: z.string().trim().min(1).optional(),
  eventTypes: z.array(WebhookEventTypeSchema).min(1).max(16),
  webhookPath: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .regex(/^[a-zA-Z0-9/_-]+$/, 'webhookPath must be a clean relative path')
    .default('webhook/yt-studio-events'),
  workflowId: z.string().trim().min(1).max(120).optional(),
  enabled: z.boolean().default(true),
});

export const UpdateN8nTriggerSubscriptionSchema = CreateN8nTriggerSubscriptionSchema.partial();

export const ListN8nTriggerSubscriptionsQuerySchema = z.object({
  channelId: z.string().trim().min(1).optional(),
  eventType: WebhookEventTypeSchema.optional(),
  enabled: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .transform((v) => (typeof v === 'boolean' ? v : v === 'true'))
    .optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const EmitN8nTriggerEventRequestSchema = z.object({
  eventType: WebhookEventTypeSchema,
  channelId: z.string().trim().min(1).optional(),
  data: z.record(z.unknown()).default({}),
});

export type CreateN8nTriggerSubscriptionInput = z.infer<
  typeof CreateN8nTriggerSubscriptionSchema
>;
export type UpdateN8nTriggerSubscriptionInput = z.infer<
  typeof UpdateN8nTriggerSubscriptionSchema
>;
export type ListN8nTriggerSubscriptionsQueryInput = z.infer<
  typeof ListN8nTriggerSubscriptionsQuerySchema
>;
export type EmitN8nTriggerEventRequestInput = z.infer<
  typeof EmitN8nTriggerEventRequestSchema
>;

export type WebhookEventType = z.infer<typeof WebhookEventTypeSchema>;
export type N8nWebhookPayload = z.infer<typeof N8nWebhookPayloadSchema>;

export const N8nTemplateCategoryEnum = z.enum([
  'DISTRIBUTION',
  'MODERATION',
  'PRODUCTION',
  'ANALYTICS',
  'OPERATIONS',
]);

export const N8nWorkflowNodeSchema = z.object({
  id: z.string().trim().min(1),
  name: z.string().trim().min(1),
  type: z.string().trim().min(1),
  typeVersion: z.number().positive(),
  position: z.tuple([z.number(), z.number()]),
  parameters: z.record(z.unknown()).default({}),
});

export const N8nWorkflowBlueprintSchema = z.object({
  name: z.string().trim().min(2).max(160),
  active: z.boolean().default(false),
  nodes: z.array(N8nWorkflowNodeSchema).min(2),
  connections: z.record(z.unknown()).default({}),
  settings: z.record(z.unknown()).default({ executionOrder: 'v1' }),
});

export const N8nTemplateParameterSchema = z.object({
  key: z.string().trim().min(1).max(60),
  label: z.string().trim().min(1).max(100),
  description: z.string().trim().min(1).max(300),
  required: z.boolean().default(false),
  defaultValue: z.string().trim().max(240).optional(),
});

export const N8nWorkflowTemplateSchema = z.object({
  templateId: z.string().trim().min(2).max(80),
  name: z.string().trim().min(2).max(160),
  description: z.string().trim().min(5).max(500),
  category: N8nTemplateCategoryEnum,
  version: z.string().trim().min(1).default('1.0.0'),
  triggerEvents: z.array(WebhookEventTypeSchema).min(1),
  defaultWebhookPath: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .regex(/^[a-zA-Z0-9/_-]+$/),
  requiredCredentials: z.array(z.string().trim().min(1)).default([]),
  tags: z.array(z.string().trim().min(1)).default([]),
  parameters: z.array(N8nTemplateParameterSchema).default([]),
  blueprint: N8nWorkflowBlueprintSchema,
});

export const ListN8nTemplatesQuerySchema = z.object({
  category: N8nTemplateCategoryEnum.optional(),
  eventType: WebhookEventTypeSchema.optional(),
  search: z.string().trim().max(100).optional(),
});

export const InstantiateN8nTemplateRequestSchema = z.object({
  channelId: z.string().trim().min(1).optional(),
  customName: z.string().trim().min(2).max(160).optional(),
  webhookPath: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .regex(/^[a-zA-Z0-9/_-]+$/, 'webhookPath must be a clean relative path')
    .optional(),
  parameters: z.record(z.string().max(1000)).default({}),
});

export type N8nTemplateCategory = z.infer<typeof N8nTemplateCategoryEnum>;
export type N8nWorkflowNode = z.infer<typeof N8nWorkflowNodeSchema>;
export type N8nWorkflowBlueprint = z.infer<typeof N8nWorkflowBlueprintSchema>;
export type N8nTemplateParameter = z.infer<typeof N8nTemplateParameterSchema>;
export type N8nWorkflowTemplate = z.infer<typeof N8nWorkflowTemplateSchema>;
export type ListN8nTemplatesQueryInput = z.infer<typeof ListN8nTemplatesQuerySchema>;
export type InstantiateN8nTemplateRequestInput = z.infer<
  typeof InstantiateN8nTemplateRequestSchema
>;

export const CreateN8nWorkflowRequestSchema = z
  .object({
    channelId: z.string().trim().min(1).optional(),
    templateId: z.string().trim().min(2).max(80).optional(),
    parameters: z.record(z.string().max(1000)).default({}),
    customName: z.string().trim().min(2).max(160).optional(),
    webhookPath: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .regex(/^[a-zA-Z0-9/_-]+$/, 'webhookPath must be a clean relative path')
      .optional(),
    blueprint: N8nWorkflowBlueprintSchema.optional(),
    triggerEvents: z.array(WebhookEventTypeSchema).max(16).optional(),
    autoRegisterTrigger: z.boolean().default(true),
    activate: z.boolean().default(false),
    changelog: z.string().trim().max(500).optional(),
  })
  .refine((data) => Boolean(data.templateId || data.blueprint), {
    message: 'Either templateId or blueprint must be provided',
    path: ['templateId'],
  });

export const UpdateN8nWorkflowRequestSchema = z
  .object({
    name: z.string().trim().min(2).max(160).optional(),
    active: z.boolean().optional(),
    nodes: z.array(N8nWorkflowNodeSchema).min(2).optional(),
    connections: z.record(z.unknown()).optional(),
    settings: z.record(z.unknown()).optional(),
    triggerEvents: z.array(WebhookEventTypeSchema).max(16).optional(),
    webhookPath: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .regex(/^[a-zA-Z0-9/_-]+$/, 'webhookPath must be a clean relative path')
      .optional(),
    changelog: z.string().trim().max(500).optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one workflow field must be provided for update',
  });

export const ListN8nWorkflowsQuerySchema = z.object({
  channelId: z.string().trim().min(1).optional(),
  templateId: z.string().trim().min(1).optional(),
  active: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .transform((v) => (typeof v === 'boolean' ? v : v === 'true'))
    .optional(),
  search: z.string().trim().max(100).optional(),
  syncRemote: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .transform((v) => (typeof v === 'boolean' ? v : v === 'true'))
    .default(false),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type CreateN8nWorkflowRequestInput = z.infer<typeof CreateN8nWorkflowRequestSchema>;
export type UpdateN8nWorkflowRequestInput = z.infer<typeof UpdateN8nWorkflowRequestSchema>;
export type ListN8nWorkflowsQueryInput = z.infer<typeof ListN8nWorkflowsQuerySchema>;

export const N8nExecutionStatusEnum = z.enum([
  'RUNNING',
  'SUCCEEDED',
  'FAILED',
  'WAITING',
  'CANCELED',
]);

export const N8nExecutionModeEnum = z.enum([
  'webhook',
  'trigger',
  'manual',
  'retry',
  'internal',
]);

export const N8nExecutionNodeLogSchema = z.object({
  nodeName: z.string().trim().min(1).max(160),
  nodeType: z.string().trim().max(120).optional(),
  status: z.enum(['SUCCEEDED', 'FAILED', 'RUNNING', 'SKIPPED']),
  executionTimeMs: z.number().nonnegative().optional(),
  itemsOut: z.number().int().nonnegative().optional(),
  errorMessage: z.string().max(500).optional(),
});

export const ListN8nExecutionsQuerySchema = z.object({
  workflowId: z.string().trim().min(1).optional(),
  status: N8nExecutionStatusEnum.optional(),
  syncRemote: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .transform((v) => (typeof v === 'boolean' ? v : v === 'true'))
    .default(false),
  search: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const SyncN8nExecutionsRequestSchema = z.object({
  workflowId: z.string().trim().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  includeNodeData: z.boolean().default(true),
});

export type N8nExecutionStatus = z.infer<typeof N8nExecutionStatusEnum>;
export type N8nExecutionMode = z.infer<typeof N8nExecutionModeEnum>;
export type N8nExecutionNodeLog = z.infer<typeof N8nExecutionNodeLogSchema>;
export type ListN8nExecutionsQueryInput = z.infer<typeof ListN8nExecutionsQuerySchema>;
export type SyncN8nExecutionsRequestInput = z.infer<typeof SyncN8nExecutionsRequestSchema>;

export const N8nCredentialTypeEnum = z.enum([
  'ytStudioApi',
  'slackApi',
  'discordWebhookApi',
  'twitterOAuth2Api',
  'notionApi',
]);

export const CreateN8nCredentialRequestSchema = z.object({
  name: z.string().trim().min(2, 'Credential name must be at least 2 characters').max(120),
  type: N8nCredentialTypeEnum.default('ytStudioApi'),
  baseUrl: z.string().url().optional(),
  data: z.record(z.unknown()).default({}),
  accessToken: z.string().trim().min(8).max(4096).optional(),
  includeWebhookSecret: z.boolean().default(true),
});

export const ListN8nCredentialsQuerySchema = z.object({
  type: N8nCredentialTypeEnum.optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const ReplayWebhookDeliveryRequestSchema = z
  .object({
    webhookPath: z.string().trim().min(1).max(200).optional(),
    maxRetries: z.coerce.number().int().min(0).max(5).optional(),
  })
  .strict();

export const RetryAllFailedDeliveriesRequestSchema = z
  .object({
    eventType: WebhookEventTypeSchema.optional(),
    limit: z.coerce.number().int().min(1).max(100).default(25),
    maxRetries: z.coerce.number().int().min(0).max(5).optional(),
  })
  .strict();

export const ReplayN8nExecutionRequestSchema = z
  .object({
    loadWorkflow: z.boolean().optional(),
  })
  .strict();

export const N8nWorkflowVersionSourceEnum = z.enum([
  'CREATE',
  'UPDATE',
  'ROLLBACK',
  'IMPORT',
]);

export const N8nWorkflowVersionSnapshotSchema = z.object({
  version: z.number().int().min(1),
  name: z.string().trim().min(2).max(160),
  active: z.boolean().default(false),
  webhookPath: z.string().trim().max(200).optional(),
  triggerEvents: z.array(WebhookEventTypeSchema).default([]),
  nodeCount: z.number().int().min(0),
  nodesSummary: z
    .array(
      z.object({
        name: z.string().trim().min(1),
        type: z.string().trim().min(1),
      }),
    )
    .default([]),
  blueprintSnapshot: N8nWorkflowBlueprintSchema,
  changelog: z.string().trim().max(500).optional(),
  source: N8nWorkflowVersionSourceEnum.default('UPDATE'),
  createdByUserId: z.string().trim().optional(),
  createdAt: z.string().datetime(),
});

export const RollbackN8nWorkflowRequestSchema = z.object({
  targetVersion: z.coerce.number().int().min(1),
  changelog: z.string().trim().max(500).optional(),
});

export const ExportN8nWorkflowQuerySchema = z.object({
  includeHistory: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .transform((v) => (typeof v === 'boolean' ? v : v === 'true'))
    .default(true),
  refreshRemote: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .transform((v) => (typeof v === 'boolean' ? v : v === 'true'))
    .default(false),
});

export const N8nWorkflowExportBundleSchema = z.object({
  schemaVersion: z.literal('yt-studio-n8n-workflow/v1').default('yt-studio-n8n-workflow/v1'),
  exportedAt: z.string().datetime(),
  workspaceId: z.string().trim().min(1).optional(),
  workflow: z.object({
    id: z.string().trim().optional(),
    n8nWorkflowId: z.string().trim().optional(),
    name: z.string().trim().min(2).max(160),
    version: z.number().int().min(1).default(1),
    active: z.boolean().default(false),
    templateId: z.string().trim().optional(),
    channelId: z.string().trim().optional(),
    webhookPath: z.string().trim().max(200).optional(),
    triggerEvents: z.array(WebhookEventTypeSchema).default([]),
  }),
  n8nJson: N8nWorkflowBlueprintSchema,
  versions: z.array(N8nWorkflowVersionSnapshotSchema).default([]),
});

export const ImportN8nWorkflowRequestSchema = z
  .object({
    bundle: N8nWorkflowExportBundleSchema.optional(),
    n8nJson: N8nWorkflowBlueprintSchema.optional(),
    channelId: z.string().trim().min(1).optional(),
    customName: z.string().trim().min(2).max(160).optional(),
    webhookPath: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .regex(/^[a-zA-Z0-9/_-]+$/, 'webhookPath must be a clean relative path')
      .optional(),
    triggerEvents: z.array(WebhookEventTypeSchema).max(16).optional(),
    autoRegisterTrigger: z.boolean().default(true),
    activate: z.boolean().default(false),
    preserveVersionHistory: z.boolean().default(true),
    changelog: z.string().trim().max(500).optional(),
  })
  .refine((data) => Boolean(data.bundle || data.n8nJson), {
    message: 'Either bundle or n8nJson must be provided for workflow import',
    path: ['n8nJson'],
  });

export type N8nCredentialType = z.infer<typeof N8nCredentialTypeEnum>;
export type CreateN8nCredentialRequestInput = z.infer<
  typeof CreateN8nCredentialRequestSchema
>;
export type ListN8nCredentialsQueryInput = z.infer<typeof ListN8nCredentialsQuerySchema>;
export type N8nInboundAction = z.infer<typeof N8nInboundActionEnum>;
export type N8nInboundWebhookRequestInput = z.infer<typeof N8nInboundWebhookRequestSchema>;
export type WebhookDeliveryDirection = z.infer<typeof WebhookDeliveryDirectionEnum>;
export type WebhookDeliveryStatus = z.infer<typeof WebhookDeliveryStatusEnum>;
export type DispatchN8nWebhookRequestInput = z.infer<typeof DispatchN8nWebhookRequestSchema>;
export type ListWebhookDeliveriesQueryInput = z.infer<typeof ListWebhookDeliveriesQuerySchema>;
export type ReplayWebhookDeliveryRequestInput = z.infer<
  typeof ReplayWebhookDeliveryRequestSchema
>;
export type RetryAllFailedDeliveriesRequestInput = z.infer<
  typeof RetryAllFailedDeliveriesRequestSchema
>;
export type ReplayN8nExecutionRequestInput = z.infer<typeof ReplayN8nExecutionRequestSchema>;
export type N8nWorkflowVersionSource = z.infer<typeof N8nWorkflowVersionSourceEnum>;
export type N8nWorkflowVersionSnapshot = z.infer<typeof N8nWorkflowVersionSnapshotSchema>;
export type RollbackN8nWorkflowRequestInput = z.infer<
  typeof RollbackN8nWorkflowRequestSchema
>;
export type ExportN8nWorkflowQueryInput = z.infer<typeof ExportN8nWorkflowQuerySchema>;
export type N8nWorkflowExportBundle = z.infer<typeof N8nWorkflowExportBundleSchema>;
export type ImportN8nWorkflowRequestInput = z.infer<typeof ImportN8nWorkflowRequestSchema>;
