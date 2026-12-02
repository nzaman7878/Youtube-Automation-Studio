import { describe, it, expect, beforeEach } from 'vitest';
import {
  AuditAction,
  AuditTarget,
  QueueName,
  computeNextCronRun,
  isValidCronExpression,
  type ListScheduledTasksQueryInput,
} from '@yt-studio/shared';
import {
  ScheduledTaskModel,
  type IScheduledTaskDocument,
} from '../models/schedule.model.js';
import {
  type CreateScheduledTaskRecord,
  type IScheduledTaskRepository,
  type RecordScheduleExecutionInput,
  type UpdateScheduledTaskPatch,
} from '../repositories/schedule.repository.js';
import {
  BackgroundJobModel,
  type IBackgroundJobDocument,
} from '../models/job.model.js';
import {
  computeObservabilityDetailsFromDocs,
  createEmptyJobStatusCounts,
  type CreateBackgroundJobRecord,
  type IJobRepository,
} from '../repositories/job.repository.js';
import { type PaginatedResult } from '../repositories/base.repository.js';
import { AuditLogModel, type IAuditLogDocument } from '../models/audit-log.model.js';
import {
  type AuditLogPage,
  type CreateAuditLogRecord,
  type IAuditLogRepository,
} from '../repositories/audit-log.repository.js';
import { AuditService } from '../services/audit.service.js';
import { JobLifecycleService } from '../services/job-lifecycle.service.js';
import { SchedulerService } from '../services/scheduler.service.js';

class InMemoryScheduledTaskRepository implements IScheduledTaskRepository {
  public tasks: IScheduledTaskDocument[] = [];

  public async createTask(data: CreateScheduledTaskRecord): Promise<IScheduledTaskDocument> {
    const doc = new ScheduledTaskModel({
      ...data,
      runCount: 0,
      isDeleted: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    this.tasks.push(doc);
    return doc;
  }

  public async findByIdInWorkspace(workspaceId: string, scheduleId: string) {
    return (
      this.tasks.find(
        (t) => String(t._id) === scheduleId && t.workspaceId === workspaceId && !t.isDeleted,
      ) ?? null
    );
  }

  public async findByNameInWorkspace(workspaceId: string, name: string) {
    return (
      this.tasks.find(
        (t) => t.workspaceId === workspaceId && t.name === name && !t.isDeleted,
      ) ?? null
    );
  }

  public async listByWorkspace(
    workspaceId: string,
    query: Partial<ListScheduledTasksQueryInput> = {},
  ): Promise<PaginatedResult<IScheduledTaskDocument>> {
    const filtered = this.tasks.filter((t) => {
      if (t.workspaceId !== workspaceId || t.isDeleted) return false;
      if (query.queueName && t.queueName !== query.queueName) return false;
      if (query.enabled !== undefined && t.enabled !== query.enabled) return false;
      return true;
    });
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    return {
      data: filtered.slice((page - 1) * limit, page * limit),
      total: filtered.length,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(filtered.length / limit)),
    };
  }

  public async updateTaskInWorkspace(
    workspaceId: string,
    scheduleId: string,
    patch: UpdateScheduledTaskPatch,
  ) {
    const existing = await this.findByIdInWorkspace(workspaceId, scheduleId);
    if (!existing) return null;
    if (patch.name !== undefined) existing.name = patch.name;
    if (patch.cronExpression !== undefined) existing.cronExpression = patch.cronExpression;
    if (patch.timezone !== undefined) existing.timezone = patch.timezone;
    if (patch.payload !== undefined) existing.payload = patch.payload;
    if (patch.enabled !== undefined) existing.enabled = patch.enabled;
    if (patch.nextRunAt !== undefined) existing.nextRunAt = patch.nextRunAt;
    existing.updatedAt = new Date();
    return existing;
  }

  public async findDueTasks(asOf: Date, workspaceId?: string) {
    return this.tasks
      .filter(
        (t) =>
          t.enabled &&
          !t.isDeleted &&
          (!workspaceId || t.workspaceId === workspaceId) &&
          t.nextRunAt.getTime() <= asOf.getTime(),
      )
      .sort((a, b) => a.nextRunAt.getTime() - b.nextRunAt.getTime());
  }

  public async recordExecution(scheduleId: string, execution: RecordScheduleExecutionInput) {
    const existing = this.tasks.find((t) => String(t._id) === scheduleId && !t.isDeleted);
    if (!existing) return null;
    existing.lastRunAt = execution.executedAt;
    existing.nextRunAt = execution.nextRunAt;
    existing.runCount += 1;
    existing.lastJobId = execution.lastJobId;
    existing.lastError = execution.lastError;
    return existing;
  }

  public async softDeleteInWorkspace(workspaceId: string, scheduleId: string) {
    const existing = await this.findByIdInWorkspace(workspaceId, scheduleId);
    if (!existing) return null;
    existing.isDeleted = true;
    existing.enabled = false;
    existing.deletedAt = new Date();
    return existing;
  }
  public async countEnabledSummaryInWorkspace(workspaceId: string) {
    const active = this.tasks.filter((t) => t.workspaceId === workspaceId && !t.isDeleted);
    const enabled = active.filter((t) => t.enabled).length;
    return { enabled, disabled: active.length - enabled, total: active.length };
  }
}

class InMemoryJobRepository implements IJobRepository {
  public jobs: IBackgroundJobDocument[] = [];
  public async createJob(data: CreateBackgroundJobRecord) {
    const doc = new BackgroundJobModel({ ...data, createdAt: new Date(), updatedAt: new Date() });
    this.jobs.push(doc);
    return doc;
  }
  public async findByIdInWorkspace() {
    return null;
  }
  public async findByIdempotencyKey() {
    return null;
  }
  public async listByWorkspace() {
    return { data: [], total: 0, page: 1, limit: 20, totalPages: 1 };
  }
  public async markActive() {
    return null;
  }
  public async updateProgress() {
    return null;
  }
  public async markCompleted() {
    return null;
  }
  public async recordAttemptFailure() {
    return null;
  }
  public async requeueForRetry() {
    return null;
  }
  public async markCancelledInWorkspace() {
    return null;
  }
  public async markDeadLettered() {
    return null;
  }
  public async findRetryDueJobs() {
    return [];
  }
  public async getWorkspaceJobMetrics() {
    return {
      total: 0,
      byStatus: createEmptyJobStatusCounts(),
      byQueue: Object.values(QueueName).reduce(
        (acc, q) => {
          acc[q] = { total: 0, byStatus: createEmptyJobStatusCounts() };
          return acc;
        },
        {} as Record<QueueName, { total: number; byStatus: ReturnType<typeof createEmptyJobStatusCounts> }>,
      ),
    };
  }
  public async getWorkspaceObservabilityDetails(
    workspaceId: string,
    staleBefore: Date,
    now: Date = new Date(),
  ) {
    return computeObservabilityDetailsFromDocs(this.jobs, workspaceId, staleBefore, now);
  }
}

class InMemoryAuditLogRepository implements IAuditLogRepository {
  public entries: IAuditLogDocument[] = [];
  public async createEntry(data: CreateAuditLogRecord): Promise<IAuditLogDocument> {
    const doc = new AuditLogModel({ ...data, createdAt: new Date() });
    this.entries.push(doc);
    return doc;
  }
  public async findById(): Promise<IAuditLogDocument | null> {
    return null;
  }
  public async findManyByWorkspace(): Promise<AuditLogPage> {
    return { data: [], total: 0, page: 1, limit: 20, totalPages: 0 };
  }
}

describe('Phase 44: Scheduler (cron-like) service', () => {
  let scheduleRepo: InMemoryScheduledTaskRepository;
  let jobRepo: InMemoryJobRepository;
  let auditRepo: InMemoryAuditLogRepository;
  let now: Date;

  beforeEach(() => {
    scheduleRepo = new InMemoryScheduledTaskRepository();
    jobRepo = new InMemoryJobRepository();
    auditRepo = new InMemoryAuditLogRepository();
    now = new Date('2026-12-01T10:12:30.000Z');
  });

  it('validates 5-field cron expressions + @aliases and computes exact timezone-aware nextRunAt timestamps', () => {
    expect(isValidCronExpression('*/15 * * * *')).toBe(true);
    expect(isValidCronExpression('@daily')).toBe(true);
    expect(isValidCronExpression('invalid cron')).toBe(false);
    expect(isValidCronExpression('65 * * * *')).toBe(false);

    // Every 15 minutes after 10:12:30 UTC -> 10:15:00Z
    const next15 = computeNextCronRun('*/15 * * * *', 'UTC', now);
    expect(next15.toISOString()).toBe('2026-12-01T10:15:00.000Z');

    // Daily at 00:15 America/Los_Angeles (PST = UTC-8 in Dec -> 08:15:00Z next morning)
    const nextLa = computeNextCronRun('15 0 * * *', 'America/Los_Angeles', now);
    expect(nextLa.toISOString()).toBe('2026-12-02T08:15:00.000Z');
  });

  it('creates, updates, pauses, seeds workspace defaults, and dispatches due cron tasks cleanly', async () => {
    const audit = new AuditService(auditRepo);
    const lifecycle = new JobLifecycleService({
      jobRepo,
      audit,
      nowProvider: () => now,
    });
    const scheduler = new SchedulerService({
      scheduleRepo,
      jobLifecycle: lifecycle,
      audit,
      nowProvider: () => now,
    });

    const created = await scheduler.createSchedule('ws-cron', {
      name: 'quarter-hour-sync',
      channelId: 'ch-1',
      queueName: QueueName.CHANNEL_SYNC,
      jobName: 'channel.sync',
      cronExpression: '*/15 * * * *',
      timezone: 'UTC',
      payload: { syncUploads: true },
      enabled: true,
    });
    const schedId = created['id'] as string;
    expect(new Date(created['nextRunAt'] as string).toISOString()).toBe(
      '2026-12-01T10:15:00.000Z',
    );

    // Duplicate name rejected cleanly
    await expect(
      scheduler.createSchedule('ws-cron', {
        name: 'quarter-hour-sync',
        queueName: QueueName.CHANNEL_SYNC,
        jobName: 'channel.sync',
        cronExpression: '*/15 * * * *',
        timezone: 'UTC',
        payload: {},
        enabled: true,
      }),
    ).rejects.toThrow(/already exists/);

    // Tick at 10:14:00Z -> nothing due yet
    const earlyTick = await scheduler.dispatchDueSchedules({
      workspaceId: 'ws-cron',
      asOf: new Date('2026-12-01T10:14:00.000Z'),
    });
    expect(earlyTick.dueCount).toBe(0);

    // Tick at 10:15:05Z -> triggers 1 job and advances nextRunAt to 10:30:00Z
    const dueTick = await scheduler.dispatchDueSchedules({
      workspaceId: 'ws-cron',
      asOf: new Date('2026-12-01T10:15:05.000Z'),
    });
    expect(dueTick.triggeredCount).toBe(1);
    expect(dueTick.triggeredJobs[0]?.nextRunAt).toBe('2026-12-01T10:30:00.000Z');
    expect(jobRepo.jobs).toHaveLength(1);

    // Re-running tick at 10:15:10Z does NOT double-fire
    const duplicateTick = await scheduler.dispatchDueSchedules({
      workspaceId: 'ws-cron',
      asOf: new Date('2026-12-01T10:15:10.000Z'),
    });
    expect(duplicateTick.triggeredCount).toBe(0);

    // Pausing disables firing even when time passes 10:30Z
    await scheduler.updateSchedule('ws-cron', schedId, { enabled: false });
    const pausedTick = await scheduler.dispatchDueSchedules({
      workspaceId: 'ws-cron',
      asOf: new Date('2026-12-01T10:31:00.000Z'),
    });
    expect(pausedTick.dueCount).toBe(0);

    // Seeding default studio schedules populates 3 canonical schedules idempotently
    const seeded = await scheduler.seedDefaultWorkspaceSchedules('ws-defaults', 'ch-default');
    expect(seeded).toHaveLength(3);
    const seededAgain = await scheduler.seedDefaultWorkspaceSchedules('ws-defaults', 'ch-default');
    expect(seededAgain).toHaveLength(3);

    // Delete removes schedule
    const deleted = await scheduler.deleteSchedule('ws-cron', schedId);
    expect(deleted.deleted).toBe(true);
    const deleteAudit = auditRepo.entries.find(
      (e) =>
        e.targetType === AuditTarget.WORKFLOW &&
        e.action === AuditAction.DELETE &&
        e.metadata?.['event'] === 'SCHEDULED_TASK_DELETED',
    );
    expect(deleteAudit).toBeDefined();
  });
});
