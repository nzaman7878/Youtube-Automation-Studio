import {
  VideoPipelineStatus,
  type AgentRunStatus,
  type DashboardOverview,
  type DashboardOverviewQueryInput,
} from '@yt-studio/shared';
import { NotFoundError } from '../errors/app-error.js';
import {
  agentRunRepository,
  type IAgentRunRepository,
} from '../repositories/agent-run.repository.js';
import {
  auditLogRepository,
  type IAuditLogRepository,
} from '../repositories/audit-log.repository.js';
import {
  channelRepository,
  type IChannelRepository,
} from '../repositories/channel.repository.js';
import {
  deadLetterRepository,
  type IDeadLetterRepository,
} from '../repositories/dead-letter.repository.js';
import {
  n8nExecutionLogRepository,
  type IN8nExecutionLogRepository,
} from '../repositories/n8n-execution-log.repository.js';
import {
  n8nWorkflowRepository,
  type IN8nWorkflowRepository,
} from '../repositories/n8n-workflow.repository.js';
import {
  videoRepository,
  type IVideoRepository,
} from '../repositories/video.repository.js';
import {
  workspaceRepository,
  type IWorkspaceRepository,
} from '../repositories/workspace.repository.js';
import {
  quotaTrackerService,
  type QuotaTrackerService,
} from './quota-tracker.service.js';

function createEmptyPipelineCounts(): Record<VideoPipelineStatus, number> {
  return {
    [VideoPipelineStatus.IDEA]: 0,
    [VideoPipelineStatus.RESEARCH]: 0,
    [VideoPipelineStatus.SCRIPTING]: 0,
    [VideoPipelineStatus.ASSET_PREPARATION]: 0,
    [VideoPipelineStatus.SEO_REVIEW]: 0,
    [VideoPipelineStatus.SCHEDULED]: 0,
    [VideoPipelineStatus.PUBLISHED]: 0,
    [VideoPipelineStatus.FAILED]: 0,
  };
}

function toIsoString(value?: Date | string): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string' && value.trim()) {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }
  return new Date().toISOString();
}

/**
 * Aggregates real-time workspace channels, video pipeline stages, PST quota budget,
 * HITL agent runs, n8n workflow health, DLQ alerts, and audit activity for the Dashboard Overview.
 */
export class DashboardService {
  private readonly workspaceRepo: IWorkspaceRepository;
  private readonly channelRepo: IChannelRepository;
  private readonly videoRepo: IVideoRepository;
  private readonly agentRunRepo: IAgentRunRepository;
  private readonly n8nWorkflowRepo: IN8nWorkflowRepository;
  private readonly n8nExecRepo: IN8nExecutionLogRepository;
  private readonly dlqRepo: IDeadLetterRepository;
  private readonly auditRepo: IAuditLogRepository;
  private readonly quotaTracker: Pick<QuotaTrackerService, 'getWorkspaceQuotaStatus'>;

  constructor(deps?: {
    workspaceRepo?: IWorkspaceRepository;
    channelRepo?: IChannelRepository;
    videoRepo?: IVideoRepository;
    agentRunRepo?: IAgentRunRepository;
    n8nWorkflowRepo?: IN8nWorkflowRepository;
    n8nExecRepo?: IN8nExecutionLogRepository;
    dlqRepo?: IDeadLetterRepository;
    auditRepo?: IAuditLogRepository;
    quotaTracker?: Pick<QuotaTrackerService, 'getWorkspaceQuotaStatus'>;
  }) {
    this.workspaceRepo = deps?.workspaceRepo ?? workspaceRepository;
    this.channelRepo = deps?.channelRepo ?? channelRepository;
    this.videoRepo = deps?.videoRepo ?? videoRepository;
    this.agentRunRepo = deps?.agentRunRepo ?? agentRunRepository;
    this.n8nWorkflowRepo = deps?.n8nWorkflowRepo ?? n8nWorkflowRepository;
    this.n8nExecRepo = deps?.n8nExecRepo ?? n8nExecutionLogRepository;
    this.dlqRepo = deps?.dlqRepo ?? deadLetterRepository;
    this.auditRepo = deps?.auditRepo ?? auditLogRepository;
    this.quotaTracker = deps?.quotaTracker ?? quotaTrackerService;
  }

  public async getWorkspaceOverview(
    workspaceId: string,
    query: Partial<DashboardOverviewQueryInput> = {},
  ): Promise<DashboardOverview> {
    const workspace = await this.workspaceRepo.findById(workspaceId);
    if (!workspace) {
      throw new NotFoundError('Workspace not found');
    }

    const channelFilter = query.channelId?.trim() || undefined;
    const activityLimit = Math.min(25, Math.max(1, query.activityLimit ?? 8));

    const [
      channels,
      videosPage,
      scheduledPage,
      quotaStatus,
      agentRunsPage,
      activeWorkflowsPage,
      execSummary,
      recentExecsPage,
      dlqSummary,
      auditPage,
    ] = await Promise.all([
      this.channelRepo.listByWorkspace(workspaceId, true),
      this.videoRepo.listByWorkspace(workspaceId, {
        channelId: channelFilter,
        page: 1,
        limit: 100,
      }),
      this.videoRepo.listScheduledByWorkspace(workspaceId, {
        channelId: channelFilter,
        page: 1,
        limit: 5,
      }),
      this.quotaTracker.getWorkspaceQuotaStatus(workspaceId),
      this.agentRunRepo.listByWorkspace(workspaceId, {
        channelId: channelFilter,
        page: 1,
        limit: 100,
      }),
      this.n8nWorkflowRepo.listByWorkspace(workspaceId, {
        channelId: channelFilter,
        active: true,
        page: 1,
        limit: 100,
      }),
      this.n8nExecRepo.getSummaryInWorkspace(workspaceId),
      this.n8nExecRepo.listByWorkspace(workspaceId, { page: 1, limit: 5 }),
      this.dlqRepo.countByStatusInWorkspace(workspaceId),
      this.auditRepo.findManyByWorkspace(workspaceId, {
        page: 1,
        limit: activityLimit,
      }),
    ]);

    const visibleChannels = channelFilter
      ? channels.filter((ch) => String(ch._id) === channelFilter)
      : channels;

    const channelItems = visibleChannels.map((ch) => ({
      id: String(ch._id),
      youtubeChannelId: ch.youtubeChannelId,
      title: ch.metadata.title,
      subscriberCount: ch.metadata.subscriberCount ?? 0,
      viewCount: ch.metadata.viewCount ?? 0,
      videoCount: ch.metadata.videoCount ?? 0,
      syncStatus: ch.syncStatus,
      isDefault: Boolean(ch.isDefault),
      isActive: Boolean(ch.isActive),
    }));

    const defaultChannel = channels.find((ch) => ch.isDefault) ?? channels[0];

    const byStage = createEmptyPipelineCounts();
    for (const vid of videosPage.data) {
      byStage[vid.status] = (byStage[vid.status] ?? 0) + 1;
    }

    const upcomingSchedules = scheduledPage.data
      .filter((vid) => Boolean(vid.metadata.scheduledPublishTime))
      .map((vid) => ({
        videoId: String(vid._id),
        channelId: vid.channelId,
        title: vid.metadata.title,
        publishAt: toIsoString(vid.metadata.scheduledPublishTime),
        privacyStatus: vid.metadata.privacyStatus,
      }));

    const statusCounts: Record<AgentRunStatus, number> = {
      PENDING: 0,
      RUNNING: 0,
      AWAITING_APPROVAL: 0,
      COMPLETED: 0,
      FAILED: 0,
      CANCELLED: 0,
    };

    const pendingApprovals = [];
    for (const run of agentRunsPage.data) {
      statusCounts[run.status] = (statusCounts[run.status] ?? 0) + 1;
      if (run.status === 'AWAITING_APPROVAL' && pendingApprovals.length < 5) {
        pendingApprovals.push({
          runId: String(run._id),
          agentType: run.agentType,
          ...(run.stage ? { stage: run.stage } : {}),
          createdAt: toIsoString(run.createdAt),
        });
      }
    }

    const remainingUploadUnits = Math.max(
      0,
      quotaStatus.remainingTotalUnits - quotaStatus.remainingGeneralUnits,
    );

    return {
      workspace: {
        id: String(workspace._id),
        name: workspace.name,
        slug: workspace.slug,
        tier: workspace.tier,
      },
      channels: {
        total: visibleChannels.length,
        active: visibleChannels.filter((ch) => ch.isActive).length,
        ...(defaultChannel ? { defaultChannelId: String(defaultChannel._id) } : {}),
        totalSubscribers: channelItems.reduce((sum, c) => sum + c.subscriberCount, 0),
        totalViews: channelItems.reduce((sum, c) => sum + c.viewCount, 0),
        items: channelItems,
      },
      pipeline: {
        totalVideos: videosPage.total,
        byStage,
      },
      upcomingSchedules,
      quota: {
        datePst: quotaStatus.datePst,
        nextResetAt: quotaStatus.nextResetAt,
        usedUnits: quotaStatus.usedUnits,
        dailyQuotaLimit: quotaStatus.dailyQuotaLimit,
        reservedUploadQuota: quotaStatus.reservedUploadQuota,
        remainingGeneralUnits: quotaStatus.remainingGeneralUnits,
        remainingUploadUnits,
        percentUsed: quotaStatus.percentUsed,
        circuitBreakerPercent: quotaStatus.circuitBreakerPercent,
        circuitBreakerOpen: quotaStatus.circuitBreakerOpen,
      },
      ai: {
        totalRuns: agentRunsPage.total,
        awaitingApprovalCount: statusCounts.AWAITING_APPROVAL,
        completedCount: statusCounts.COMPLETED,
        failedCount: statusCounts.FAILED,
        latestStatusCounts: statusCounts,
        pendingApprovals,
      },
      automation: {
        activeWorkflows: activeWorkflowsPage.total,
        totalExecutions: execSummary.total,
        succeededExecutions: execSummary.succeeded,
        failedExecutions: execSummary.failed,
        runningExecutions: execSummary.running,
        dlqPendingCount: dlqSummary.pendingReview,
        recentExecutions: recentExecsPage.data.map((ex) => ({
          id: String(ex._id),
          workflowName: ex.workflowName,
          n8nExecutionId: ex.n8nExecutionId,
          status: ex.status,
          startedAt: toIsoString(ex.startedAt),
          ...(ex.durationMs !== undefined ? { durationMs: ex.durationMs } : {}),
        })),
      },
      recentActivity: auditPage.data.map((entry) => ({
        id: String(entry._id),
        action: entry.action,
        targetType: entry.targetType,
        targetId: entry.targetId,
        ...(entry.userId ? { userId: entry.userId } : {}),
        createdAt: toIsoString(entry.createdAt),
      })),
      generatedAt: new Date().toISOString(),
    };
  }
}

export const dashboardService = new DashboardService();
