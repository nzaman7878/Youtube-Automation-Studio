import { describe, it, expect, beforeEach } from 'vitest';
import {
  JobStatus,
  QueueName,
  buildJobIdempotencyKey,
  computeNextCronRun,
  type ListJobsQueryInput,
  type ListScheduledTasksQueryInput,
} from '@yt-studio/shared';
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
import { type PaginatedResult } from '../repositories/base.repository.js';
import { AuditLogModel, type IAuditLogDocument } from '../models/audit-log.model.js';
import {
  type AuditLogPage,
  type CreateAuditLogRecord,
  type IAuditLogRepository,
} from '../repositories/audit-log.repository.js';
import { AuditService } from '../services/audit.service.js';
import {
  InMemoryIdempotencyStore,
  RedisIdempotencyStore,
  type RedisIdempotencyClientLike,
} from '../services/idempotency-store.js';
import {
  IdempotencyService,
  computePayloadFingerprint,
} from '../services/idempotency.service.js';
import { JobLifecycleService } from '../services/job-lifecycle.service.js';
import { SchedulerService } from '../services/scheduler.service.js';

class InMemoryJobRepository implements IJobRepository {
  public jobs: IBackgroundJobDocument[] = [];
  public async createJob(data: CreateBackgroundJobRecord) {
    const doc = new BackgroundJobModel({
      ...data,
      status: JobStatus.QUEUED,
      progressPercent: 0,
      attemptsMade: 0,
      attemptLogs: [],
      isDeleted: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    this.jobs.push(doc);
    return doc;
  }
  public async findByIdInWorkspace() {
    return null;
  }
  public async findByIdempotencyKey(workspaceId: string, idempotencyKey: string) {
    return (
      this.jobs.find(
        (j) =>
          j.workspaceId === workspaceId &&
          j.idempotencyKey === idempotencyKey &&
          !j.isDeleted,
      ) ?? null
    );
  }
  public async listByWorkspace(
    _workspaceId: string,
    _q?: Partial<ListJobsQueryInput>,
  ): Promise<PaginatedResult<IBackgroundJobDocument>> {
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

class InMemoryScheduledTaskRepository implements IScheduledTaskRepository {
  public tasks: IScheduledTaskDocument[] = [];
  public async createTask(data: CreateScheduledTaskRecord) {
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
  public async findByIdInWorkspace() {
    return null;
  }
  public async findByNameInWorkspace() {
    return null;
  }
  public async listByWorkspace(
    _ws: string,
    _q?: Partial<ListScheduledTasksQueryInput>,
  ): Promise<PaginatedResult<IScheduledTaskDocument>> {
    return { data: [], total: 0, page: 1, limit: 20, totalPages: 1 };
  }
  public async updateTaskInWorkspace(_w: string, _id: string, _p: UpdateScheduledTaskPatch) {
    return null;
  }
  public async findDueTasks(asOf: Date, workspaceId?: string) {
    return this.tasks.filter(
      (t) =>
        t.enabled &&
        !t.isDeleted &&
        (!workspaceId || t.workspaceId === workspaceId) &&
        t.nextRunAt.getTime() <= asOf.getTime(),
    );
  }
  public async recordExecution(scheduleId: string, execution: RecordScheduleExecutionInput) {
    const existing = this.tasks.find((t) => String(t._id) === scheduleId);
    if (!existing) return null;
    existing.lastRunAt = execution.executedAt;
    existing.nextRunAt = execution.nextRunAt;
    existing.runCount += 1;
    existing.lastJobId = execution.lastJobId;
    return existing;
  }
  public async softDeleteInWorkspace() {
    return null;
  }
  public async countEnabledSummaryInWorkspace() {
    return { enabled: 0, disabled: 0, total: 0 };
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

describe('Phase 45: Idempotency and dedupe', () => {
  let nowMs: number;
  let store: InMemoryIdempotencyStore;
  let idempotency: IdempotencyService;

  beforeEach(() => {
    nowMs = 1_760_000_000_000;
    store = new InMemoryIdempotencyStore(() => nowMs);
    idempotency = new IdempotencyService(store);
  });

  it('produces order-invariant SHA-256 payload fingerprints and standardized idempotency keys', () => {
    const key = buildJobIdempotencyKey({
      workspaceId: 'ws-1',
      channelId: 'ch-9',
      action: 'video.upload',
      entityId: 'vid-5',
    });
    expect(key).toBe('ws-1:ch-9:video.upload:vid-5');

    const h1 = computePayloadFingerprint({ b: 2, a: 1, nested: { y: 'y', x: 'x' } });
    const h2 = computePayloadFingerprint({ a: 1, nested: { x: 'x', y: 'y' }, b: 2 });
    const h3 = computePayloadFingerprint({ a: 1, nested: { x: 'changed', y: 'y' }, b: 2 });
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
  });

  it('deduplicates repeat calls, rejects payload mismatch with 409, and clears record cleanly on failure', async () => {
    let executions = 0;

    const first = await idempotency.executeOnce(
      {
        workspaceId: 'ws-1',
        idempotencyKey: 'upload-req-1',
        payload: { videoId: 'v1', size: 1024 },
      },
      async () => {
        executions += 1;
        return { jobId: 'job-created-1' };
      },
    );
    expect(first.deduplicated).toBe(false);
    expect(first.result).toEqual({ jobId: 'job-created-1' });
    expect(executions).toBe(1);

    // Repeat with identical payload (different key ordering) returns cached result without invoking fn
    const repeat = await idempotency.executeOnce(
      {
        workspaceId: 'ws-1',
        idempotencyKey: 'upload-req-1',
        payload: { size: 1024, videoId: 'v1' },
      },
      async () => {
        executions += 1;
        return { jobId: 'should-not-run' };
      },
    );
    expect(repeat.deduplicated).toBe(true);
    expect(repeat.result).toEqual({ jobId: 'job-created-1' });
    expect(executions).toBe(1);

    // Same idempotency key with different payload throws ConflictError
    await expect(
      idempotency.executeOnce(
        {
          workspaceId: 'ws-1',
          idempotencyKey: 'upload-req-1',
          payload: { videoId: 'v1', size: 9999 },
        },
        async () => ({ jobId: 'bad' }),
      ),
    ).rejects.toThrow(/different payload/);

    // Failed invocation cleans IN_PROGRESS record so subsequent retry succeeds cleanly
    await expect(
      idempotency.executeOnce(
        { workspaceId: 'ws-1', idempotencyKey: 'flaky-req', payload: { x: 1 } },
        async () => {
          throw new Error('Transient DB blip');
        },
      ),
    ).rejects.toThrow(/Transient DB blip/);

    const recovered = await idempotency.executeOnce(
      { workspaceId: 'ws-1', idempotencyKey: 'flaky-req', payload: { x: 1 } },
      async () => ({ ok: true }),
    );
    expect(recovered.deduplicated).toBe(false);
    expect(recovered.result).toEqual({ ok: true });
  });

  it('enforces atomic distributed lock ownership in both InMemory and RedisIdempotencyStore', async () => {
    const lockA = await idempotency.tryAcquireLock('cron:win-1', 10);
    expect(lockA).not.toBeNull();

    // Contending worker cannot acquire active lock
    const contended = await idempotency.tryAcquireLock('cron:win-1', 10);
    expect(contended).toBeNull();

    // Advance past 10s TTL -> expired lock can now be acquired cleanly
    nowMs += 11_000;
    const lockB = await idempotency.tryAcquireLock('cron:win-1', 10);
    expect(lockB).not.toBeNull();
    await lockB?.release();

    // Verify RedisIdempotencyStore owner-checked Lua release prevents wrong-token unlock
    const kv = new Map<string, string>();
    const mockRedis: RedisIdempotencyClientLike = {
      async get(key) {
        return kv.get(key) ?? null;
      },
      async set(key, value, _ex, _ttl, mode) {
        if (mode === 'NX' && kv.has(key)) return null;
        kv.set(key, value);
        return 'OK';
      },
      async setex(key, _sec, value) {
        kv.set(key, value);
        return 'OK';
      },
      async del(key) {
        return kv.delete(key) ? 1 : 0;
      },
      async eval(_script, _numKeys, ...args) {
        const [key, token] = [String(args[0]), String(args[1])];
        if (kv.get(key) === token) {
          kv.delete(key);
          return 1;
        }
        return 0;
      },
    };

    const redisStore = new RedisIdempotencyStore(mockRedis);
    expect(await redisStore.acquireLock('lock:r1', 'owner-1', 30)).toBe(true);
    expect(await redisStore.acquireLock('lock:r1', 'owner-2', 30)).toBe(false);
    expect(await redisStore.releaseLock('lock:r1', 'owner-2')).toBe(false);
    expect(await redisStore.releaseLock('lock:r1', 'owner-1')).toBe(true);
  });

  it('deduplicates tracked jobs by idempotencyKey and prevents concurrent SchedulerService replicas from double-firing', async () => {
    const jobRepo = new InMemoryJobRepository();
    const scheduleRepo = new InMemoryScheduledTaskRepository();
    const audit = new AuditService(new InMemoryAuditLogRepository());
    const lifecycle = new JobLifecycleService({ jobRepo, audit });

    const job1 = await lifecycle.createTrackedJob({
      workspaceId: 'ws-job',
      channelId: 'ch-1',
      queueName: QueueName.VIDEO_UPLOAD,
      jobName: 'video.upload',
      idempotencyKey: 'ws-job:ch-1:video.upload:v1',
      payload: { videoId: 'v1' },
    });
    const job2 = await lifecycle.createTrackedJob({
      workspaceId: 'ws-job',
      channelId: 'ch-1',
      queueName: QueueName.VIDEO_UPLOAD,
      jobName: 'video.upload',
      idempotencyKey: 'ws-job:ch-1:video.upload:v1',
      payload: { videoId: 'v1' },
    });

    expect(jobRepo.jobs).toHaveLength(1);
    expect(job2['id']).toBe(job1['id']);
    expect(job2['deduplicated']).toBe(true);

    // Payload mismatch under same idempotencyKey raises 409 ConflictError
    await expect(
      lifecycle.createTrackedJob({
        workspaceId: 'ws-job',
        channelId: 'ch-1',
        queueName: QueueName.VIDEO_UPLOAD,
        jobName: 'video.upload',
        idempotencyKey: 'ws-job:ch-1:video.upload:v1',
        payload: { videoId: 'v2' },
      }),
    ).rejects.toThrow(/conflicts/);

    // Simulate two concurrent SchedulerService replicas hitting the same due window
    const dueAt = new Date('2026-12-01T14:00:00.000Z');
    const task = await scheduleRepo.createTask({
      workspaceId: 'ws-sched',
      name: 'concurrent-sync',
      queueName: QueueName.CHANNEL_SYNC,
      jobName: 'channel.sync',
      cronExpression: '*/15 * * * *',
      timezone: 'UTC',
      payload: {},
      enabled: true,
      nextRunAt: dueAt,
    });

    // Pre-acquire window lock as if Replica B grabbed it first
    const heldLock = await idempotency.tryAcquireLock(
      `cron:ws-sched:${String(task._id)}:${dueAt.toISOString()}`,
      30,
    );
    expect(heldLock).not.toBeNull();

    const scheduler = new SchedulerService({
      scheduleRepo,
      jobLifecycle: lifecycle,
      idempotency,
      audit,
      nowProvider: () => new Date('2026-12-01T14:00:05.000Z'),
    });

    // Replica A skips locked window cleanly
    const blockedTick = await scheduler.dispatchDueSchedules({
      workspaceId: 'ws-sched',
      asOf: new Date('2026-12-01T14:00:05.000Z'),
    });
    expect(blockedTick.triggeredCount).toBe(0);

    // After Replica B releases lock, window runs once cleanly and advances nextRunAt
    await heldLock?.release();
    const okTick = await scheduler.dispatchDueSchedules({
      workspaceId: 'ws-sched',
      asOf: new Date('2026-12-01T14:00:05.000Z'),
    });
    expect(okTick.triggeredCount).toBe(1);
    expect(okTick.triggeredJobs[0]?.nextRunAt).toBe(
      computeNextCronRun('*/15 * * * *', 'UTC', new Date('2026-12-01T14:00:05.000Z')).toISOString(),
    );
  });
});
