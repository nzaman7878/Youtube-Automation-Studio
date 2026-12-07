import { z } from 'zod';
import {
  AgentRunStatusEnum,
  AgentType,
} from './ai.schema.js';
import { AuditAction, AuditTarget } from './audit.schema.js';
import { PrivacyStatusSchema, VideoPipelineStatusSchema } from './video.schema.js';
import { SubscriptionTier } from './workspace.schema.js';

export const DashboardOverviewQuerySchema = z.object({
  channelId: z.string().trim().min(1).optional(),
  activityLimit: z.coerce.number().int().min(1).max(25).default(8),
});

export const DashboardChannelCardSchema = z.object({
  id: z.string().trim().min(1),
  youtubeChannelId: z.string().trim().min(1),
  title: z.string().trim().min(1),
  subscriberCount: z.number().int().min(0),
  viewCount: z.number().int().min(0),
  videoCount: z.number().int().min(0),
  syncStatus: z.string().trim().min(1),
  isDefault: z.boolean(),
  isActive: z.boolean(),
});

export const DashboardUpcomingScheduleSchema = z.object({
  videoId: z.string().trim().min(1),
  channelId: z.string().trim().min(1),
  title: z.string().trim().min(1),
  publishAt: z.string().datetime(),
  privacyStatus: PrivacyStatusSchema,
});

export const DashboardPendingApprovalSchema = z.object({
  runId: z.string().trim().min(1),
  agentType: z.nativeEnum(AgentType),
  stage: VideoPipelineStatusSchema.optional(),
  createdAt: z.string().datetime(),
});

export const DashboardExecutionItemSchema = z.object({
  id: z.string().trim().min(1),
  workflowName: z.string().trim().min(1),
  n8nExecutionId: z.string().trim().min(1),
  status: z.enum(['RUNNING', 'SUCCEEDED', 'FAILED', 'WAITING', 'CANCELED']),
  startedAt: z.string().datetime(),
  durationMs: z.number().int().min(0).optional(),
});

export const DashboardActivityItemSchema = z.object({
  id: z.string().trim().min(1),
  action: z.nativeEnum(AuditAction),
  targetType: z.nativeEnum(AuditTarget),
  targetId: z.string().trim().min(1),
  userId: z.string().trim().optional(),
  createdAt: z.string().datetime(),
});

export const DashboardOverviewSchema = z.object({
  workspace: z.object({
    id: z.string().trim().min(1),
    name: z.string().trim().min(1),
    slug: z.string().trim().min(1),
    tier: z.nativeEnum(SubscriptionTier),
  }),
  channels: z.object({
    total: z.number().int().min(0),
    active: z.number().int().min(0),
    defaultChannelId: z.string().trim().optional(),
    totalSubscribers: z.number().int().min(0),
    totalViews: z.number().int().min(0),
    items: z.array(DashboardChannelCardSchema),
  }),
  pipeline: z.object({
    totalVideos: z.number().int().min(0),
    byStage: z.record(VideoPipelineStatusSchema, z.number().int().min(0)),
  }),
  upcomingSchedules: z.array(DashboardUpcomingScheduleSchema),
  quota: z.object({
    datePst: z.string(),
    nextResetAt: z.string(),
    usedUnits: z.number().int().min(0),
    dailyQuotaLimit: z.number().int().min(0),
    reservedUploadQuota: z.number().int().min(0),
    remainingGeneralUnits: z.number().int().min(0),
    remainingUploadUnits: z.number().int().min(0),
    percentUsed: z.number().min(0),
    circuitBreakerPercent: z.number().min(0),
    circuitBreakerOpen: z.boolean(),
  }),
  ai: z.object({
    totalRuns: z.number().int().min(0),
    awaitingApprovalCount: z.number().int().min(0),
    completedCount: z.number().int().min(0),
    failedCount: z.number().int().min(0),
    latestStatusCounts: z.record(AgentRunStatusEnum, z.number().int().min(0)).optional(),
    pendingApprovals: z.array(DashboardPendingApprovalSchema),
  }),
  automation: z.object({
    activeWorkflows: z.number().int().min(0),
    totalExecutions: z.number().int().min(0),
    succeededExecutions: z.number().int().min(0),
    failedExecutions: z.number().int().min(0),
    runningExecutions: z.number().int().min(0),
    dlqPendingCount: z.number().int().min(0),
    recentExecutions: z.array(DashboardExecutionItemSchema),
  }),
  recentActivity: z.array(DashboardActivityItemSchema),
  generatedAt: z.string().datetime(),
});

export type DashboardOverviewQueryInput = z.infer<typeof DashboardOverviewQuerySchema>;
export type DashboardOverview = z.infer<typeof DashboardOverviewSchema>;
export type DashboardChannelCard = z.infer<typeof DashboardChannelCardSchema>;
export type DashboardUpcomingSchedule = z.infer<typeof DashboardUpcomingScheduleSchema>;
export type DashboardPendingApproval = z.infer<typeof DashboardPendingApprovalSchema>;
export type DashboardExecutionItem = z.infer<typeof DashboardExecutionItemSchema>;
export type DashboardActivityItem = z.infer<typeof DashboardActivityItemSchema>;
