import {
  AuditAction,
  AuditTarget,
  QueueName,
  RealtimeEventType,
  buildJobIdempotencyKey,
  computeNextCronRun,
  type CreateScheduledTaskInput,
  type ListScheduledTasksQueryInput,
  type UpdateScheduledTaskInput,
} from '@yt-studio/shared';
import { config } from '../config.js';
import { ConflictError, NotFoundError } from '../errors/app-error.js';
import { logger } from '../logger/index.js';
import { type IScheduledTaskDocument } from '../models/schedule.model.js';
import {
  scheduledTaskRepository,
  type IScheduledTaskRepository,
} from '../repositories/schedule.repository.js';
import { auditService, type IAuditService } from './audit.service.js';
import {
  idempotencyService,
  type IdempotencyService,
} from './idempotency.service.js';
import {
  jobLifecycleService,
  type JobLifecycleService,
} from './job-lifecycle.service.js';
import {
  n8nTriggerDispatcher,
  type N8nTriggerDispatcherService,
} from './n8n-trigger-dispatcher.service.js';
import { realtimeService, type RealtimeService } from './realtime.service.js';
import { type WorkspaceAuditContext } from './workspace.service.js';

export type SerializedSchedule = Record<string, unknown>;

export interface DispatchCronSchedulesResult {
  asOf: string;
  dueCount: number;
  triggeredCount: number;
  triggeredJobs: Array<{
    scheduleId: string;
    name: string;
    jobId: string;
    nextRunAt: string;
  }>;
  failed: Array<{ scheduleId: string; name: string; error: string }>;
}

function serializeSchedule(doc: IScheduledTaskDocument): SerializedSchedule {
  return (typeof doc.toJSON === 'function' ? doc.toJSON() : doc) as SerializedSchedule;
}

export class SchedulerService {
  private readonly schedules: IScheduledTaskRepository;
  private readonly jobs: JobLifecycleService;
  private readonly idempotency: IdempotencyService;
  private readonly audit: IAuditService;
  private readonly realtime: RealtimeService;
  private readonly triggers?: N8nTriggerDispatcherService;
  private readonly nowProvider: () => Date;

  constructor(deps?: {
    scheduleRepo?: IScheduledTaskRepository;
    jobLifecycle?: JobLifecycleService;
    idempotency?: IdempotencyService;
    audit?: IAuditService;
    realtime?: RealtimeService;
    triggers?: N8nTriggerDispatcherService;
    nowProvider?: () => Date;
  }) {
    this.schedules = deps?.scheduleRepo ?? scheduledTaskRepository;
    this.jobs = deps?.jobLifecycle ?? jobLifecycleService;
    this.idempotency = deps?.idempotency ?? idempotencyService;
    this.audit = deps?.audit ?? auditService;
    this.realtime = deps?.realtime ?? realtimeService;
    this.triggers =
      deps?.triggers ?? (config.NODE_ENV === 'test' ? undefined : n8nTriggerDispatcher);
    this.nowProvider = deps?.nowProvider ?? (() => new Date());
  }

  public async createSchedule(
    workspaceId: string,
    input: CreateScheduledTaskInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<SerializedSchedule> {
    const existingByName = await this.schedules.findByNameInWorkspace(
      workspaceId,
      input.name,
    );
    if (existingByName) {
      throw new ConflictError(`A scheduled task named '${input.name}' already exists in workspace`);
    }

    const now = this.nowProvider();
    const timezone = input.timezone ?? 'UTC';
    const nextRunAt = computeNextCronRun(input.cronExpression, timezone, now);

    const created = await this.schedules.createTask({
      workspaceId,
      channelId: input.channelId,
      name: input.name,
      queueName: input.queueName,
      jobName: input.jobName,
      cronExpression: input.cronExpression,
      timezone,
      payload: input.payload ?? {},
      enabled: input.enabled ?? true,
      nextRunAt,
    });

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.CREATE,
      targetType: AuditTarget.WORKFLOW,
      targetId: String(created._id),
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      newState: {
        name: created.name,
        queueName: created.queueName,
        cronExpression: created.cronExpression,
        timezone: created.timezone,
        enabled: created.enabled,
        nextRunAt: created.nextRunAt.toISOString(),
      },
      metadata: { event: 'SCHEDULED_TASK_CREATED' },
    });

    return serializeSchedule(created);
  }

  public async getSchedule(
    workspaceId: string,
    scheduleId: string,
  ): Promise<SerializedSchedule> {
    const doc = await this.schedules.findByIdInWorkspace(workspaceId, scheduleId);
    if (!doc) {
      throw new NotFoundError('Scheduled task not found in workspace');
    }
    return serializeSchedule(doc);
  }

  public async listSchedules(
    workspaceId: string,
    query: Partial<ListScheduledTasksQueryInput> = {},
  ): Promise<{
    schedules: SerializedSchedule[];
    pagination: { total: number; page: number; limit: number; totalPages: number };
  }> {
    const page = await this.schedules.listByWorkspace(workspaceId, query);
    return {
      schedules: page.data.map(serializeSchedule),
      pagination: {
        total: page.total,
        page: page.page,
        limit: page.limit,
        totalPages: page.totalPages,
      },
    };
  }

  public async updateSchedule(
    workspaceId: string,
    scheduleId: string,
    input: UpdateScheduledTaskInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<SerializedSchedule> {
    const existing = await this.schedules.findByIdInWorkspace(workspaceId, scheduleId);
    if (!existing) {
      throw new NotFoundError('Scheduled task not found in workspace');
    }

    if (input.name && input.name !== existing.name) {
      const collision = await this.schedules.findByNameInWorkspace(workspaceId, input.name);
      if (collision) {
        throw new ConflictError(`A scheduled task named '${input.name}' already exists in workspace`);
      }
    }

    const nextCron = input.cronExpression ?? existing.cronExpression;
    const nextTz = input.timezone ?? existing.timezone;
    const shouldRecomputeNextRun =
      input.cronExpression !== undefined ||
      input.timezone !== undefined ||
      (input.enabled === true && !existing.enabled);

    const nextRunAt = shouldRecomputeNextRun
      ? computeNextCronRun(nextCron, nextTz, this.nowProvider())
      : undefined;

    const updated = await this.schedules.updateTaskInWorkspace(workspaceId, scheduleId, {
      name: input.name,
      cronExpression: input.cronExpression,
      timezone: input.timezone,
      payload: input.payload,
      enabled: input.enabled,
      ...(nextRunAt ? { nextRunAt } : {}),
    });

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.UPDATE,
      targetType: AuditTarget.WORKFLOW,
      targetId: scheduleId,
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      previousState: {
        cronExpression: existing.cronExpression,
        enabled: existing.enabled,
      },
      newState: {
        cronExpression: (updated ?? existing).cronExpression,
        enabled: (updated ?? existing).enabled,
      },
      metadata: { event: 'SCHEDULED_TASK_UPDATED' },
    });

    return serializeSchedule(updated ?? existing);
  }

  public async deleteSchedule(
    workspaceId: string,
    scheduleId: string,
    auditContext?: WorkspaceAuditContext,
  ): Promise<{ id: string; deleted: boolean }> {
    const existing = await this.schedules.softDeleteInWorkspace(workspaceId, scheduleId);
    if (!existing) {
      throw new NotFoundError('Scheduled task not found in workspace');
    }

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.DELETE,
      targetType: AuditTarget.WORKFLOW,
      targetId: scheduleId,
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      previousState: { name: existing.name },
      metadata: { event: 'SCHEDULED_TASK_DELETED' },
    });

    return { id: scheduleId, deleted: true };
  }

  public async triggerScheduleNow(
    workspaceId: string,
    scheduleId: string,
    auditContext?: WorkspaceAuditContext,
  ): Promise<{ schedule: SerializedSchedule; job: Record<string, unknown> }> {
    const existing = await this.schedules.findByIdInWorkspace(workspaceId, scheduleId);
    if (!existing) {
      throw new NotFoundError('Scheduled task not found in workspace');
    }

    const now = this.nowProvider();
    const job = await this.jobs.createTrackedJob(
      {
        workspaceId: existing.workspaceId,
        channelId: existing.channelId,
        queueName: existing.queueName,
        jobName: existing.jobName,
        payload: {
          ...existing.payload,
          workspaceId: existing.workspaceId,
          ...(existing.channelId ? { channelId: existing.channelId } : {}),
          scheduledTaskId: scheduleId,
          triggeredManually: true,
          triggeredAt: now.toISOString(),
        },
      },
      undefined,
      auditContext,
    );

    const jobId = String(job['id']);
    const updated = await this.schedules.recordExecution(scheduleId, {
      executedAt: now,
      nextRunAt: existing.nextRunAt,
      lastJobId: jobId,
      lastError: undefined,
    });

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.UPDATE,
      targetType: AuditTarget.WORKFLOW,
      targetId: scheduleId,
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      newState: { lastJobId: jobId, lastRunAt: now.toISOString() },
      metadata: { event: 'SCHEDULED_TASK_TRIGGERED_MANUALLY' },
    });

    await this.realtime.emitSafe({
      type: RealtimeEventType.SCHEDULE_TRIGGERED,
      workspaceId,
      jobId,
      queueName: existing.queueName,
      channelId: existing.channelId,
      data: {
        scheduleId,
        name: existing.name,
        jobId,
        manual: true,
      },
    });

    if (this.triggers) {
      await this.triggers.emitTriggerEventSafe(
        {
          workspaceId,
          eventType: 'schedule.triggered',
          channelId: existing.channelId,
          data: {
            scheduleId,
            name: existing.name,
            queueName: existing.queueName,
            jobName: existing.jobName,
            jobId,
            manual: true,
          },
        },
        auditContext,
      );
    }

    return {
      schedule: serializeSchedule(updated ?? existing),
      job,
    };
  }

  public async dispatchDueSchedules(options?: {
    workspaceId?: string;
    asOf?: Date;
    onJobEnqueued?: (job: Record<string, unknown>, task: IScheduledTaskDocument) => Promise<void> | void;
  }): Promise<DispatchCronSchedulesResult> {
    const asOf = options?.asOf ?? this.nowProvider();
    const dueTasks = await this.schedules.findDueTasks(asOf, options?.workspaceId);

    const triggeredJobs: DispatchCronSchedulesResult['triggeredJobs'] = [];
    const failed: DispatchCronSchedulesResult['failed'] = [];

    for (const task of dueTasks) {
      const scheduleId = String(task._id);
      const scheduledWindow = task.nextRunAt.toISOString();
      const windowLockKey = `cron:${task.workspaceId}:${scheduleId}:${scheduledWindow}`;
      const lock = await this.idempotency.tryAcquireLock(windowLockKey, 30);
      if (!lock) {
        // Another concurrent worker replica already owns this cron window
        continue;
      }

      const nextRunAt = computeNextCronRun(task.cronExpression, task.timezone, asOf);

      try {
        const idempotencyKey = buildJobIdempotencyKey({
          workspaceId: task.workspaceId,
          channelId: task.channelId,
          action: task.jobName,
          entityId: scheduleId,
          windowBucket: scheduledWindow,
        });

        const job = await this.jobs.createTrackedJob({
          workspaceId: task.workspaceId,
          channelId: task.channelId,
          queueName: task.queueName,
          jobName: task.jobName,
          idempotencyKey,
          payload: {
            ...task.payload,
            workspaceId: task.workspaceId,
            ...(task.channelId ? { channelId: task.channelId } : {}),
            scheduledTaskId: scheduleId,
            scheduledFor: scheduledWindow,
          },
        });

        const jobId = String(job['id']);
        await this.schedules.recordExecution(scheduleId, {
          executedAt: asOf,
          nextRunAt,
          lastJobId: jobId,
          lastError: undefined,
        });

        if (options?.onJobEnqueued) {
          await options.onJobEnqueued(job, task);
        }

        await this.realtime.emitSafe({
          type: RealtimeEventType.SCHEDULE_TRIGGERED,
          workspaceId: task.workspaceId,
          jobId,
          queueName: task.queueName,
          channelId: task.channelId,
          data: {
            scheduleId,
            name: task.name,
            jobId,
            manual: false,
            nextRunAt: nextRunAt.toISOString(),
          },
        });

        if (this.triggers) {
          await this.triggers.emitTriggerEventSafe({
            workspaceId: task.workspaceId,
            eventType: 'schedule.triggered',
            channelId: task.channelId,
            data: {
              scheduleId,
              name: task.name,
              queueName: task.queueName,
              jobName: task.jobName,
              jobId,
              manual: false,
              nextRunAt: nextRunAt.toISOString(),
            },
          });
        }

        triggeredJobs.push({
          scheduleId,
          name: task.name,
          jobId,
          nextRunAt: nextRunAt.toISOString(),
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unknown scheduler error';
        await this.schedules.recordExecution(scheduleId, {
          executedAt: asOf,
          nextRunAt,
          lastError: message,
        });
        failed.push({ scheduleId, name: task.name, error: message });
        logger.warn({ scheduleId, name: task.name, err }, 'Failed to trigger scheduled task');
      } finally {
        await lock.release();
      }
    }

    return {
      asOf: asOf.toISOString(),
      dueCount: dueTasks.length,
      triggeredCount: triggeredJobs.length,
      triggeredJobs,
      failed,
    };
  }

  public async seedDefaultWorkspaceSchedules(
    workspaceId: string,
    channelId?: string,
    auditContext?: WorkspaceAuditContext,
  ): Promise<SerializedSchedule[]> {
    const defaults: Array<CreateScheduledTaskInput> = [
      {
        name: 'channel-periodic-sync',
        channelId,
        queueName: QueueName.CHANNEL_SYNC,
        jobName: 'channel.sync_all',
        cronExpression: '0 */6 * * *',
        timezone: 'UTC',
        payload: {},
        enabled: true,
      },
      {
        name: 'scheduled-publish-dispatcher',
        channelId,
        queueName: QueueName.VIDEO_PUBLISH,
        jobName: 'video.dispatch_due',
        cronExpression: '* * * * *',
        timezone: 'UTC',
        payload: {},
        enabled: true,
      },
      {
        name: 'daily-analytics-snapshot',
        channelId,
        queueName: QueueName.ANALYTICS_INGEST,
        jobName: 'analytics.daily_ingest',
        cronExpression: '15 0 * * *',
        timezone: 'America/Los_Angeles',
        payload: {},
        enabled: true,
      },
    ];

    const created: SerializedSchedule[] = [];
    for (const def of defaults) {
      const existing = await this.schedules.findByNameInWorkspace(workspaceId, def.name);
      if (existing) {
        created.push(serializeSchedule(existing));
      } else {
        created.push(await this.createSchedule(workspaceId, def, auditContext));
      }
    }
    return created;
  }
}

export const schedulerService = new SchedulerService();
