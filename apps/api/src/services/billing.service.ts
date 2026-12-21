import {
  AuditAction,
  AuditTarget,
  evaluateUsageLimit,
  getPlanEntitlements,
  PLAN_CATALOG,
  QueueName,
  SubscriptionTier,
  type PlanEntitlements,
  type UsageMetricSummary,
  type UsageResourceKey,
} from '@yt-studio/shared';
import { NotFoundError, QuotaExceededError } from '../errors/app-error.js';
import { AgentRunModel } from '../models/agent-run.model.js';
import { BackgroundJobModel } from '../models/job.model.js';
import { ChannelModel } from '../models/channel.model.js';
import { N8nWorkflowModel } from '../models/n8n-workflow.model.js';
import { WorkspaceModel } from '../models/workspace.model.js';
import { auditService } from './audit.service.js';

export interface WorkspaceBillingUsageSnapshot {
  workspaceId: string;
  tier: SubscriptionTier;
  entitlements: PlanEntitlements;
  billingPeriodStart: string;
  usage: Record<UsageResourceKey, UsageMetricSummary>;
}

export class BillingService {
  public listPlans(): PlanEntitlements[] {
    return Object.values(PLAN_CATALOG);
  }

  public async getWorkspaceUsage(workspaceId: string): Promise<WorkspaceBillingUsageSnapshot> {
    const workspace = await WorkspaceModel.findById(workspaceId).exec();
    if (!workspace || workspace.isDeleted) {
      throw new NotFoundError('Workspace not found');
    }

    const tier = workspace.tier ?? SubscriptionTier.STARTER;
    const entitlements = getPlanEntitlements(tier);

    const now = new Date();
    const periodStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0));

    const [channelsCount, workflowsCount, aiRunsCount, uploadJobsCount] = await Promise.all([
      ChannelModel.countDocuments({ workspaceId, isDeleted: { $ne: true } }).exec(),
      N8nWorkflowModel.countDocuments({ workspaceId, isDeleted: { $ne: true } }).exec(),
      AgentRunModel.countDocuments({ workspaceId, createdAt: { $gte: periodStart } }).exec(),
      BackgroundJobModel.countDocuments({
        workspaceId,
        queueName: QueueName.VIDEO_UPLOAD,
        createdAt: { $gte: periodStart },
      }).exec(),
    ]);

    const membersCount = workspace.members?.length ?? 1;

    return {
      workspaceId,
      tier,
      entitlements,
      billingPeriodStart: periodStart.toISOString(),
      usage: {
        channels: evaluateUsageLimit(channelsCount, entitlements.maxChannels),
        members: evaluateUsageLimit(membersCount, entitlements.maxTeamMembers),
        workflows: evaluateUsageLimit(workflowsCount, entitlements.maxActiveWorkflows),
        aiGenerations: evaluateUsageLimit(aiRunsCount, entitlements.monthlyAiGenerationsLimit),
        uploadJobs: evaluateUsageLimit(uploadJobsCount, entitlements.monthlyUploadJobsLimit),
      },
    };
  }

  public async assertUsageWithinLimit(
    workspaceId: string,
    resource: UsageResourceKey,
  ): Promise<UsageMetricSummary> {
    const snapshot = await this.getWorkspaceUsage(workspaceId);
    const metric = snapshot.usage[resource];
    if (metric.exceeded) {
      throw new QuotaExceededError(
        `Plan limit reached for ${resource} (${metric.used}/${metric.limit}) on tier ${snapshot.tier}`,
      );
    }
    return metric;
  }

  public async changeWorkspacePlan(
    workspaceId: string,
    targetTier: SubscriptionTier,
    actorUserId: string,
  ): Promise<WorkspaceBillingUsageSnapshot> {
    const workspace = await WorkspaceModel.findById(workspaceId).exec();
    if (!workspace || workspace.isDeleted) {
      throw new NotFoundError('Workspace not found');
    }

    const previousTier = workspace.tier;
    const entitlements = getPlanEntitlements(targetTier);

    workspace.tier = targetTier;
    workspace.quotaConfig = {
      ...workspace.quotaConfig,
      dailyQuotaLimit: entitlements.dailyYoutubeQuotaUnits,
    };
    await workspace.save();

    await auditService.recordSafe({
      workspaceId,
      userId: actorUserId,
      action: AuditAction.UPDATE,
      targetType: AuditTarget.WORKSPACE,
      targetId: workspaceId,
      previousState: { tier: previousTier },
      newState: { tier: targetTier, dailyQuotaLimit: entitlements.dailyYoutubeQuotaUnits },
      metadata: {
        billingPlanChange: {
          from: previousTier,
          to: targetTier,
          dailyYoutubeQuotaUnits: entitlements.dailyYoutubeQuotaUnits,
        },
      },
    });

    return this.getWorkspaceUsage(workspaceId);
  }
}

export const billingService = new BillingService();
