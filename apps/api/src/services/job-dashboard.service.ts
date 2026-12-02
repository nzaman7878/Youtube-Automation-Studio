import {
  JobStatus,
  QUEUE_DEFINITIONS,
  QueueName,
  type JobDashboardSummary,
  type ObservabilityAlert,
  type ObservabilityHealthStatus,
  type QueueDashboardMetric,
  type QueueObservabilityMetric,
  type WorkspaceQueueObservabilityReport,
} from '@yt-studio/shared';
import {
  deadLetterRepository,
  type IDeadLetterRepository,
} from '../repositories/dead-letter.repository.js';
import { jobRepository, type IJobRepository } from '../repositories/job.repository.js';
import {
  scheduledTaskRepository,
  type IScheduledTaskRepository,
} from '../repositories/schedule.repository.js';
import { realtimeService, type RealtimeService } from './realtime.service.js';

function roundRate(numerator: number, denominator: number): number {
  if (denominator <= 0) return 0;
  return Math.round((numerator / denominator) * 10_000) / 100;
}

function escapePromLabel(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
}

export class JobDashboardService {
  private readonly jobs: IJobRepository;
  private readonly dlq: IDeadLetterRepository;
  private readonly schedules: IScheduledTaskRepository;
  private readonly realtime: RealtimeService;
  private readonly nowProvider: () => Date;

  constructor(deps?: {
    jobRepo?: IJobRepository;
    dlqRepo?: IDeadLetterRepository;
    scheduleRepo?: IScheduledTaskRepository;
    realtime?: RealtimeService;
    nowProvider?: () => Date;
  }) {
    this.jobs = deps?.jobRepo ?? jobRepository;
    this.dlq = deps?.dlqRepo ?? deadLetterRepository;
    this.schedules = deps?.scheduleRepo ?? scheduledTaskRepository;
    this.realtime = deps?.realtime ?? realtimeService;
    this.nowProvider = deps?.nowProvider ?? (() => new Date());
  }

  private buildQueueMetrics(
    byQueue: Awaited<ReturnType<IJobRepository['getWorkspaceJobMetrics']>>['byQueue'],
  ): QueueDashboardMetric[] {
    return Object.values(QueueName).map((queueName) => {
      const def = QUEUE_DEFINITIONS[queueName];
      const counts = byQueue[queueName];
      return {
        queueName,
        description: def.description,
        concurrency: def.concurrency,
        defaultAttempts: def.defaultAttempts,
        backoffDelayMs: def.backoffDelayMs,
        isDeadLetterQueue: Boolean(def.isDeadLetterQueue),
        total: counts.total,
        byStatus: counts.byStatus,
      };
    });
  }

  public async listQueueMetrics(workspaceId: string): Promise<QueueDashboardMetric[]> {
    const jobMetrics = await this.jobs.getWorkspaceJobMetrics(workspaceId);
    return this.buildQueueMetrics(jobMetrics.byQueue);
  }

  public async getSummary(workspaceId: string): Promise<JobDashboardSummary> {
    const [jobMetrics, dlqSummary, scheduleSummary] = await Promise.all([
      this.jobs.getWorkspaceJobMetrics(workspaceId),
      this.dlq.countByStatusInWorkspace(workspaceId),
      this.schedules.countEnabledSummaryInWorkspace(workspaceId),
    ]);

    return {
      workspaceId,
      generatedAt: this.nowProvider().toISOString(),
      totalJobs: jobMetrics.total,
      byStatus: jobMetrics.byStatus,
      queues: this.buildQueueMetrics(jobMetrics.byQueue),
      dlq: dlqSummary,
      schedules: scheduleSummary,
    };
  }

  public async getObservabilityReport(
    workspaceId: string,
    staleMinutes = 15,
  ): Promise<WorkspaceQueueObservabilityReport> {
    const now = this.nowProvider();
    const staleThresholdMinutes = Math.max(1, Math.min(1440, staleMinutes));
    const staleBefore = new Date(now.getTime() - staleThresholdMinutes * 60_000);

    const [jobMetrics, details, dlqSummary, scheduleSummary] = await Promise.all([
      this.jobs.getWorkspaceJobMetrics(workspaceId),
      this.jobs.getWorkspaceObservabilityDetails(workspaceId, staleBefore, now),
      this.dlq.countByStatusInWorkspace(workspaceId),
      this.schedules.countEnabledSummaryInWorkspace(workspaceId),
    ]);

    let globalExecSum = 0;
    let globalExecCount = 0;
    let globalWaitSum = 0;
    let globalWaitCount = 0;

    const alerts: ObservabilityAlert[] = [];

    const queues: QueueObservabilityMetric[] = this.buildQueueMetrics(
      jobMetrics.byQueue,
    ).map((base) => {
      const timing = details.byQueueTiming[base.queueName];
      globalExecSum += timing.executionSumMs;
      globalExecCount += timing.executionCount;
      globalWaitSum += timing.queueWaitSumMs;
      globalWaitCount += timing.queueWaitCount;

      const completed = base.byStatus[JobStatus.COMPLETED];
      const terminalFailures =
        base.byStatus[JobStatus.FAILED] + base.byStatus[JobStatus.DEAD_LETTER];
      const terminalTotal = completed + terminalFailures;

      const failureRatePercent = roundRate(terminalFailures, terminalTotal);
      const successRatePercent = roundRate(completed, terminalTotal);

      if (terminalTotal >= 5 && failureRatePercent >= 30) {
        alerts.push({
          severity: failureRatePercent >= 60 ? 'CRITICAL' : 'WARNING',
          code: 'HIGH_QUEUE_FAILURE_RATE',
          message: `Queue '${base.queueName}' failure rate is ${failureRatePercent}% (${terminalFailures}/${terminalTotal} terminal jobs)`,
          queueName: base.queueName,
        });
      }

      return {
        ...base,
        avgExecutionMs:
          timing.executionCount > 0
            ? Math.round(timing.executionSumMs / timing.executionCount)
            : 0,
        maxExecutionMs: timing.maxExecutionMs,
        avgQueueWaitMs:
          timing.queueWaitCount > 0
            ? Math.round(timing.queueWaitSumMs / timing.queueWaitCount)
            : 0,
        successRatePercent,
        failureRatePercent,
      };
    });

    if (details.staleActiveJobs.length > 0) {
      alerts.push({
        severity: 'CRITICAL',
        code: 'STALE_ACTIVE_JOBS',
        message: `${details.staleActiveJobs.length} active job(s) running longer than ${staleThresholdMinutes} minute(s)`,
      });
    }

    if (dlqSummary.pendingReview > 0) {
      alerts.push({
        severity: dlqSummary.pendingReview >= 10 ? 'CRITICAL' : 'WARNING',
        code: 'DLQ_PENDING_REVIEW',
        message: `${dlqSummary.pendingReview} dead-letter job(s) pending operator review`,
      });
    }

    const totalCompleted = jobMetrics.byStatus[JobStatus.COMPLETED];
    const totalTerminalFailures =
      jobMetrics.byStatus[JobStatus.FAILED] + jobMetrics.byStatus[JobStatus.DEAD_LETTER];
    const totalTerminal = totalCompleted + totalTerminalFailures;
    const failureRatePercent = roundRate(totalTerminalFailures, totalTerminal);
    const successRatePercent = roundRate(totalCompleted, totalTerminal);

    let status: ObservabilityHealthStatus = 'healthy';
    if (
      alerts.some((a) => a.severity === 'CRITICAL') ||
      (totalTerminal >= 5 && failureRatePercent >= 50)
    ) {
      status = 'critical';
    } else if (alerts.length > 0 || jobMetrics.byStatus[JobStatus.RETRYING] > 10) {
      status = 'degraded';
    }

    return {
      workspaceId,
      generatedAt: now.toISOString(),
      status,
      staleThresholdMinutes,
      totals: {
        totalJobs: jobMetrics.total,
        queued: jobMetrics.byStatus[JobStatus.QUEUED],
        active: jobMetrics.byStatus[JobStatus.ACTIVE],
        retrying: jobMetrics.byStatus[JobStatus.RETRYING],
        completed: totalCompleted,
        failed: jobMetrics.byStatus[JobStatus.FAILED],
        deadLetter: jobMetrics.byStatus[JobStatus.DEAD_LETTER],
        cancelled: jobMetrics.byStatus[JobStatus.CANCELLED],
        successRatePercent,
        failureRatePercent,
        avgExecutionMs:
          globalExecCount > 0 ? Math.round(globalExecSum / globalExecCount) : 0,
        avgQueueWaitMs:
          globalWaitCount > 0 ? Math.round(globalWaitSum / globalWaitCount) : 0,
      },
      dlq: dlqSummary,
      schedules: scheduleSummary,
      realtime: {
        activeSseConnections: this.realtime.getActiveStreamCount(workspaceId),
      },
      staleActiveJobs: details.staleActiveJobs,
      topErrorCodes: details.topErrorCodes,
      queues,
      alerts,
    };
  }

  public async renderPrometheusMetrics(
    workspaceId: string,
    staleMinutes = 15,
  ): Promise<string> {
    const report = await this.getObservabilityReport(workspaceId, staleMinutes);
    const ws = escapePromLabel(workspaceId);
    const lines: string[] = [
      '# HELP yt_studio_jobs_total Background jobs count per queue and status',
      '# TYPE yt_studio_jobs_total gauge',
    ];

    for (const q of report.queues) {
      const queueLabel = escapePromLabel(q.queueName);
      for (const status of Object.values(JobStatus)) {
        lines.push(
          `yt_studio_jobs_total{workspace_id="${ws}",queue="${queueLabel}",status="${status}"} ${q.byStatus[status]}`,
        );
      }
    }

    lines.push(
      '# HELP yt_studio_jobs_avg_execution_ms Average job execution duration in milliseconds per queue',
      '# TYPE yt_studio_jobs_avg_execution_ms gauge',
    );
    for (const q of report.queues) {
      lines.push(
        `yt_studio_jobs_avg_execution_ms{workspace_id="${ws}",queue="${escapePromLabel(q.queueName)}"} ${q.avgExecutionMs}`,
      );
    }

    lines.push(
      '# HELP yt_studio_jobs_avg_queue_wait_ms Average queue wait latency in milliseconds per queue',
      '# TYPE yt_studio_jobs_avg_queue_wait_ms gauge',
    );
    for (const q of report.queues) {
      lines.push(
        `yt_studio_jobs_avg_queue_wait_ms{workspace_id="${ws}",queue="${escapePromLabel(q.queueName)}"} ${q.avgQueueWaitMs}`,
      );
    }

    lines.push(
      '# HELP yt_studio_jobs_stale_active Number of active jobs exceeding stale threshold',
      '# TYPE yt_studio_jobs_stale_active gauge',
      `yt_studio_jobs_stale_active{workspace_id="${ws}"} ${report.staleActiveJobs.length}`,
      '# HELP yt_studio_dlq_entries Dead-letter entries by resolution status',
      '# TYPE yt_studio_dlq_entries gauge',
      `yt_studio_dlq_entries{workspace_id="${ws}",status="PENDING_REVIEW"} ${report.dlq.pendingReview}`,
      `yt_studio_dlq_entries{workspace_id="${ws}",status="REPLAYED"} ${report.dlq.replayed}`,
      `yt_studio_dlq_entries{workspace_id="${ws}",status="DISCARDED"} ${report.dlq.discarded}`,
      '# HELP yt_studio_schedules Scheduled cron tasks by state',
      '# TYPE yt_studio_schedules gauge',
      `yt_studio_schedules{workspace_id="${ws}",state="enabled"} ${report.schedules.enabled}`,
      `yt_studio_schedules{workspace_id="${ws}",state="disabled"} ${report.schedules.disabled}`,
      '# HELP yt_studio_realtime_sse_connections Active workspace SSE stream connections',
      '# TYPE yt_studio_realtime_sse_connections gauge',
      `yt_studio_realtime_sse_connections{workspace_id="${ws}"} ${report.realtime.activeSseConnections}`,
    );

    return `${lines.join('\n')}\n`;
  }
}

export const jobDashboardService = new JobDashboardService();
