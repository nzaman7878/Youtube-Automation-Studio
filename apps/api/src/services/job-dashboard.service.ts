import {
  QUEUE_DEFINITIONS,
  QueueName,
  type JobDashboardSummary,
  type QueueDashboardMetric,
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

export class JobDashboardService {
  private readonly jobs: IJobRepository;
  private readonly dlq: IDeadLetterRepository;
  private readonly schedules: IScheduledTaskRepository;
  private readonly nowProvider: () => Date;

  constructor(deps?: {
    jobRepo?: IJobRepository;
    dlqRepo?: IDeadLetterRepository;
    scheduleRepo?: IScheduledTaskRepository;
    nowProvider?: () => Date;
  }) {
    this.jobs = deps?.jobRepo ?? jobRepository;
    this.dlq = deps?.dlqRepo ?? deadLetterRepository;
    this.schedules = deps?.scheduleRepo ?? scheduledTaskRepository;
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
}

export const jobDashboardService = new JobDashboardService();
