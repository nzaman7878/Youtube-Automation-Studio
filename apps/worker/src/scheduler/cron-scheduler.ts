import {
  QueueName,
  computeNextCronRun,
  isValidCronExpression,
  isValidTimeZone,
} from '@yt-studio/shared';
import { type WorkerQueueManager } from '../queues/queue-manager.js';

export interface RegisteredWorkerCron {
  id: string;
  workspaceId: string;
  queueName: QueueName;
  jobName: string;
  cronExpression: string;
  timezone: string;
  payload: Record<string, unknown>;
  enabled: boolean;
  nextRunAt: Date;
  lastRunAt?: Date;
  runCount: number;
}

export interface CronTickSummary {
  tickAt: string;
  triggered: Array<{ id: string; queueName: QueueName; jobId: string; nextRunAt: string }>;
}

/**
 * Worker-side cron scheduler supporting deterministic `tick()` sweeps and repeating interval loops.
 */
export class WorkerCronScheduler {
  private readonly queueManager: WorkerQueueManager;
  private readonly schedules = new Map<string, RegisteredWorkerCron>();
  private readonly nowProvider: () => Date;
  private timer: NodeJS.Timeout | null = null;

  constructor(queueManager: WorkerQueueManager, nowProvider: () => Date = () => new Date()) {
    this.queueManager = queueManager;
    this.nowProvider = nowProvider;
  }

  public register(params: {
    id: string;
    workspaceId: string;
    queueName: QueueName;
    jobName: string;
    cronExpression: string;
    timezone?: string;
    payload?: Record<string, unknown>;
    enabled?: boolean;
  }): RegisteredWorkerCron {
    const tz = params.timezone ?? 'UTC';
    if (!isValidCronExpression(params.cronExpression)) {
      throw new Error(`Invalid cron expression '${params.cronExpression}'`);
    }
    if (!isValidTimeZone(tz)) {
      throw new Error(`Invalid timezone '${tz}'`);
    }

    const entry: RegisteredWorkerCron = {
      id: params.id,
      workspaceId: params.workspaceId,
      queueName: params.queueName,
      jobName: params.jobName,
      cronExpression: params.cronExpression,
      timezone: tz,
      payload: params.payload ?? {},
      enabled: params.enabled ?? true,
      nextRunAt: computeNextCronRun(params.cronExpression, tz, this.nowProvider()),
      runCount: 0,
    };

    this.schedules.set(params.id, entry);
    return entry;
  }

  public unregister(id: string): boolean {
    return this.schedules.delete(id);
  }

  public list(): RegisteredWorkerCron[] {
    return Array.from(this.schedules.values());
  }

  public async tick(asOf: Date = this.nowProvider()): Promise<CronTickSummary> {
    const triggered: CronTickSummary['triggered'] = [];

    for (const schedule of this.schedules.values()) {
      if (!schedule.enabled) {
        continue;
      }
      if (schedule.nextRunAt.getTime() > asOf.getTime()) {
        continue;
      }

      const nextRunAt = computeNextCronRun(
        schedule.cronExpression,
        schedule.timezone,
        asOf,
      );

      const scheduledWindow = schedule.nextRunAt.toISOString();
      const deterministicJobId = `cron:${schedule.id}:${scheduledWindow.replace(/[:.]/g, '-')}`;

      const enqueued = await this.queueManager.enqueue(
        schedule.queueName,
        schedule.jobName,
        {
          ...schedule.payload,
          workspaceId: schedule.workspaceId,
          cronScheduleId: schedule.id,
          scheduledFor: scheduledWindow,
        },
        { jobId: deterministicJobId },
      );

      schedule.lastRunAt = asOf;
      schedule.nextRunAt = nextRunAt;
      schedule.runCount += 1;

      triggered.push({
        id: schedule.id,
        queueName: schedule.queueName,
        jobId: enqueued.id,
        nextRunAt: nextRunAt.toISOString(),
      });
    }

    return {
      tickAt: asOf.toISOString(),
      triggered,
    };
  }

  public start(intervalMs = 60_000): void {
    if (this.timer) {
      return;
    }
    this.timer = setInterval(() => {
      void this.tick();
    }, intervalMs);
    this.timer.unref?.();
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
