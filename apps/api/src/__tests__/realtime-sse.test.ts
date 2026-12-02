import http from 'node:http';
import { type AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import {
  JobStatus,
  QueueName,
  RealtimeEventType,
  SubscriptionTier,
  UserRole,
  formatSseComment,
  formatSseFrame,
  parseRealtimeEventFilter,
  type ListDlqQueryInput,
  type ListJobsQueryInput,
  type ListScheduledTasksQueryInput,
  type RealtimeEventEnvelope,
} from '@yt-studio/shared';
import { AuditLogModel, type IAuditLogDocument } from '../models/audit-log.model.js';
import {
  DeadLetterModel,
  type IDeadLetterDocument,
} from '../models/dead-letter.model.js';
import {
  BackgroundJobModel,
  type IBackgroundJobDocument,
} from '../models/job.model.js';
import {
  ScheduledTaskModel,
  type IScheduledTaskDocument,
} from '../models/schedule.model.js';
import { WorkspaceModel, type IWorkspaceDocument } from '../models/workspace.model.js';
import {
  type AuditLogPage,
  type CreateAuditLogRecord,
  type IAuditLogRepository,
} from '../repositories/audit-log.repository.js';
import { type PaginatedResult } from '../repositories/base.repository.js';
import {
  type CreateDeadLetterRecord,
  type DeadLetterStatusSummary,
  type IDeadLetterRepository,
} from '../repositories/dead-letter.repository.js';
import {
  computeObservabilityDetailsFromDocs,
  createEmptyJobStatusCounts,
  type CreateBackgroundJobRecord,
  type IJobRepository,
  type RecordJobAttemptFailureInput,
  type WorkspaceJobMetricsResult,
} from '../repositories/job.repository.js';
import {
  type CreateScheduledTaskRecord,
  type IScheduledTaskRepository,
  type RecordScheduleExecutionInput,
  type ScheduleEnabledSummary,
  type UpdateScheduledTaskPatch,
} from '../repositories/schedule.repository.js';
import {
  type CreateWorkspaceRecord,
  type IWorkspaceRepository,
} from '../repositories/workspace.repository.js';
import { JobDashboardController } from '../controllers/job-dashboard.controller.js';
import { errorMiddleware } from '../middlewares/error.middleware.js';
import { requestIdMiddleware } from '../middlewares/request-id.middleware.js';
import { createRequireWorkspaceMember } from '../middlewares/workspace.middleware.js';
import { createJobsRouter } from '../routes/job.routes.js';
import {
  AlertDispatcherService,
  LogAlertChannel,
} from '../services/alert-dispatcher.service.js';
import { AuditService } from '../services/audit.service.js';
import { DeadLetterService } from '../services/dead-letter.service.js';
import { InMemoryIdempotencyStore } from '../services/idempotency-store.js';
import { IdempotencyService } from '../services/idempotency.service.js';
import { JobDashboardService } from '../services/job-dashboard.service.js';
import { JobLifecycleService } from '../services/job-lifecycle.service.js';
import {
  InMemoryRealtimeBus,
  REALTIME_REDIS_CHANNEL,
  RedisPubSubRealtimeBus,
  type RedisPubSubPublisherLike,
  type RedisPubSubSubscriberLike,
} from '../services/realtime-bus.js';
import { RealtimeService } from '../services/realtime.service.js';
import { SchedulerService } from '../services/scheduler.service.js';
import { signAccessToken } from '../utils/jwt.js';

class InMemoryJobRepository implements IJobRepository {
  public jobs: IBackgroundJobDocument[] = [];
  public async createJob(data: CreateBackgroundJobRecord) {
    const doc = new BackgroundJobModel({
      ...data,
      status: JobStatus.QUEUED,
      progressPercent: 0,
      attemptsMade: 0,
      attemptLogs: [],
      queuedAt: data.queuedAt ?? new Date(),
      isDeleted: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    this.jobs.push(doc);
    return doc;
  }
  public async findByIdInWorkspace(workspaceId: string, jobId: string) {
    return (
      this.jobs.find(
        (j) => String(j._id) === jobId && j.workspaceId === workspaceId && !j.isDeleted,
      ) ?? null
    );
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
    workspaceId: string,
    query: Partial<ListJobsQueryInput> = {},
  ): Promise<PaginatedResult<IBackgroundJobDocument>> {
    const filtered = this.jobs.filter((j) => {
      if (j.workspaceId !== workspaceId || j.isDeleted) return false;
      if (query.queueName && j.queueName !== query.queueName) return false;
      if (query.status && j.status !== query.status) return false;
      return true;
    });
    return { data: filtered, total: filtered.length, page: 1, limit: 20, totalPages: 1 };
  }
  public async markActive(jobId: string, attemptNumber: number, now: Date = new Date()) {
    const existing = this.jobs.find((j) => String(j._id) === jobId && !j.isDeleted);
    if (!existing) return null;
    existing.status = JobStatus.ACTIVE;
    existing.attemptsMade = Math.max(existing.attemptsMade, attemptNumber);
    existing.startedAt = existing.startedAt ?? now;
    return existing;
  }
  public async updateProgress(jobId: string, progressPercent: number, message?: string) {
    const existing = this.jobs.find((j) => String(j._id) === jobId && !j.isDeleted);
    if (!existing) return null;
    existing.progressPercent = progressPercent;
    existing.progressMessage = message;
    return existing;
  }
  public async markCompleted(
    jobId: string,
    result?: Record<string, unknown>,
    durationMs?: number,
    now: Date = new Date(),
  ) {
    const existing = this.jobs.find((j) => String(j._id) === jobId && !j.isDeleted);
    if (!existing) return null;
    existing.status = JobStatus.COMPLETED;
    existing.progressPercent = 100;
    existing.result = result;
    existing.completedAt = now;
    existing.attemptLogs.push({
      attemptNumber: Math.max(1, existing.attemptsMade),
      startedAt: existing.startedAt ?? now,
      finishedAt: now,
      durationMs,
      status: 'SUCCEEDED',
      retryable: true,
    });
    return existing;
  }
  public async recordAttemptFailure(
    jobId: string,
    failure: RecordJobAttemptFailureInput,
    now: Date = new Date(),
  ) {
    const existing = this.jobs.find((j) => String(j._id) === jobId && !j.isDeleted);
    if (!existing) return null;
    existing.status = failure.nextStatus;
    existing.attemptsMade = Math.max(existing.attemptsMade, failure.attemptNumber);
    existing.lastError = failure.errorMessage;
    existing.lastErrorCode = failure.errorCode;
    existing.nextRetryAt = failure.nextRetryAt;
    if (failure.nextStatus === JobStatus.FAILED || failure.nextStatus === JobStatus.DEAD_LETTER) {
      existing.failedAt = now;
    }
    return existing;
  }
  public async requeueForRetry(workspaceId: string, jobId: string, now: Date = new Date()) {
    const existing = await this.findByIdInWorkspace(workspaceId, jobId);
    if (!existing) return null;
    existing.status = JobStatus.QUEUED;
    existing.progressPercent = 0;
    existing.queuedAt = now;
    return existing;
  }
  public async markCancelledInWorkspace(workspaceId: string, jobId: string) {
    const existing = await this.findByIdInWorkspace(workspaceId, jobId);
    if (!existing) return null;
    existing.status = JobStatus.CANCELLED;
    return existing;
  }
  public async markDeadLettered(workspaceId: string, jobId: string) {
    const existing = await this.findByIdInWorkspace(workspaceId, jobId);
    if (!existing) return null;
    existing.status = JobStatus.DEAD_LETTER;
    return existing;
  }
  public async findRetryDueJobs() {
    return [];
  }
  public async getWorkspaceJobMetrics(): Promise<WorkspaceJobMetricsResult> {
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

class InMemoryDeadLetterRepository implements IDeadLetterRepository {
  public entries: IDeadLetterDocument[] = [];
  public async upsertEntry(data: CreateDeadLetterRecord) {
    const doc = new DeadLetterModel({
      ...data,
      status: 'PENDING_REVIEW',
      alertDispatched: false,
      deadLetteredAt: data.deadLetteredAt ?? new Date(),
      isDeleted: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    this.entries.push(doc);
    return doc;
  }
  public async findByIdInWorkspace(workspaceId: string, dlqId: string) {
    return (
      this.entries.find(
        (e) => String(e._id) === dlqId && e.workspaceId === workspaceId && !e.isDeleted,
      ) ?? null
    );
  }
  public async findByOriginalJobId() {
    return null;
  }
  public async listByWorkspace(
    _workspaceId: string,
    _query?: Partial<ListDlqQueryInput>,
  ): Promise<PaginatedResult<IDeadLetterDocument>> {
    return { data: [], total: 0, page: 1, limit: 20, totalPages: 1 };
  }
  public async countByStatusInWorkspace(): Promise<DeadLetterStatusSummary> {
    return { pendingReview: 0, replayed: 0, discarded: 0, total: 0 };
  }
  public async markAlertDispatched() {}
  public async markReplayed(workspaceId: string, dlqId: string, replayedJobId: string) {
    const existing = await this.findByIdInWorkspace(workspaceId, dlqId);
    if (!existing) return null;
    existing.status = 'REPLAYED';
    existing.replayedJobId = replayedJobId;
    return existing;
  }
  public async markDiscarded(workspaceId: string, dlqId: string) {
    const existing = await this.findByIdInWorkspace(workspaceId, dlqId);
    if (!existing) return null;
    existing.status = 'DISCARDED';
    return existing;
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
  public async findByIdInWorkspace(workspaceId: string, scheduleId: string) {
    return (
      this.tasks.find(
        (t) => String(t._id) === scheduleId && t.workspaceId === workspaceId && !t.isDeleted,
      ) ?? null
    );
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
  public async countEnabledSummaryInWorkspace(): Promise<ScheduleEnabledSummary> {
    return { enabled: 0, disabled: 0, total: 0 };
  }
  public async updateTaskInWorkspace(_w: string, _id: string, _p: UpdateScheduledTaskPatch) {
    return null;
  }
  public async findDueTasks() {
    return [];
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
}

class InMemoryWorkspaceRepository implements IWorkspaceRepository {
  public workspaces: IWorkspaceDocument[] = [];
  public async findById(id: string) {
    return this.workspaces.find((w) => String(w._id) === id && !w.isDeleted) ?? null;
  }
  public async findBySlug() {
    return null;
  }
  public async existsBySlug() {
    return false;
  }
  public async findAllForUser() {
    return [];
  }
  public async createWorkspace(data: CreateWorkspaceRecord) {
    const doc = new WorkspaceModel(data);
    this.workspaces.push(doc);
    return doc;
  }
  public async updateWorkspace() {
    return null;
  }
  public async addMember() {
    return null;
  }
  public async updateMemberRole() {
    return null;
  }
  public async removeMember() {
    return null;
  }
  public async softDeleteWorkspace() {
    return false;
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

class MockRedisPubSubPair
  implements RedisPubSubPublisherLike, RedisPubSubSubscriberLike
{
  private readonly listeners: Array<(channel: string, message: string) => void> = [];
  public subscribedChannels = new Set<string>();

  public async subscribe(channel: string): Promise<number> {
    this.subscribedChannels.add(channel);
    return this.subscribedChannels.size;
  }

  public on(
    event: 'message',
    listener: (channel: string, message: string) => void,
  ): this {
    if (event === 'message') {
      this.listeners.push(listener);
    }
    return this;
  }

  public async publish(channel: string, message: string): Promise<number> {
    if (!this.subscribedChannels.has(channel)) {
      return 0;
    }
    for (const listener of this.listeners) {
      listener(channel, message);
    }
    return this.listeners.length;
  }
}

function parseSseFrames(raw: string): Array<{
  id?: string;
  event?: string;
  data?: RealtimeEventEnvelope;
}> {
  const frames: Array<{ id?: string; event?: string; data?: RealtimeEventEnvelope }> = [];
  for (const chunk of raw.split('\n\n')) {
    const trimmed = chunk.trim();
    if (!trimmed || trimmed.startsWith(':') || trimmed.startsWith('retry:')) {
      continue;
    }
    let id: string | undefined;
    let event: string | undefined;
    let dataRaw: string | undefined;
    for (const line of chunk.split('\n')) {
      if (line.startsWith('id: ')) id = line.slice(4);
      else if (line.startsWith('event: ')) event = line.slice(7);
      else if (line.startsWith('data: ')) dataRaw = line.slice(6);
    }
    if (dataRaw) {
      frames.push({
        id,
        event,
        data: JSON.parse(dataRaw) as RealtimeEventEnvelope,
      });
    }
  }
  return frames;
}

async function readSseUntil(
  url: string,
  headers: Record<string, string>,
  triggerAndCollect: () => Promise<void>,
  expectedFrameCount: number,
): Promise<{ status: number; contentType: string | null; cacheControl: string | null; raw: string }> {
  const abortController = new AbortController();
  const res = await fetch(url, {
    headers: {
      Accept: 'text/event-stream',
      ...headers,
    },
    signal: abortController.signal,
  });

  const reader = res.body?.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  if (reader) {
    // Drain initial `retry: 3000` + `: stream-open` preamble
    while (!buffer.includes(': stream-open')) {
      const next = await reader.read();
      if (next.done) break;
      buffer += decoder.decode(next.value, { stream: true });
    }
  }

  await triggerAndCollect();

  const deadline = Date.now() + 2000;
  if (reader) {
    while (parseSseFrames(buffer).length < expectedFrameCount && Date.now() < deadline) {
      const timeoutPromise = new Promise<{ done: true; value: undefined }>((resolve) =>
        setTimeout(() => resolve({ done: true, value: undefined }), 150),
      );
      const next = await Promise.race([reader.read(), timeoutPromise]);
      if (next.done || !next.value) {
        if (parseSseFrames(buffer).length >= expectedFrameCount) break;
        continue;
      }
      buffer += decoder.decode(next.value, { stream: true });
    }
  }

  abortController.abort();
  return {
    status: res.status,
    contentType: res.headers.get('content-type'),
    cacheControl: res.headers.get('cache-control'),
    raw: buffer,
  };
}

describe('Phase 47: Realtime updates (SSE/WebSocket)', () => {
  let bus: InMemoryRealtimeBus;
  let realtime: RealtimeService;
  let jobRepo: InMemoryJobRepository;
  let dlqRepo: InMemoryDeadLetterRepository;
  let scheduleRepo: InMemoryScheduledTaskRepository;
  let workspaceRepo: InMemoryWorkspaceRepository;
  let auditRepo: InMemoryAuditLogRepository;
  let lifecycle: JobLifecycleService;
  let dlqService: DeadLetterService;
  let scheduler: SchedulerService;
  let server: http.Server | null = null;
  let baseUrl: string;
  let app: express.Express;
  let workspaceId: string;
  let otherWorkspaceId: string;
  let viewerToken: string;
  let outsiderToken: string;
  let seq = 0;

  beforeEach(async () => {
    seq = 0;
    bus = new InMemoryRealtimeBus(50);
    realtime = new RealtimeService({
      bus,
      idGenerator: () => `evt-${++seq}`,
    });
    jobRepo = new InMemoryJobRepository();
    dlqRepo = new InMemoryDeadLetterRepository();
    scheduleRepo = new InMemoryScheduledTaskRepository();
    workspaceRepo = new InMemoryWorkspaceRepository();
    auditRepo = new InMemoryAuditLogRepository();

    const audit = new AuditService(auditRepo);
    lifecycle = new JobLifecycleService({ jobRepo, audit, realtime });
    const alerts = new AlertDispatcherService({ channels: [new LogAlertChannel()] });
    dlqService = new DeadLetterService({
      dlqRepo,
      jobRepo,
      lifecycle,
      alerts,
      audit,
      realtime,
    });
    scheduler = new SchedulerService({
      scheduleRepo,
      jobLifecycle: lifecycle,
      idempotency: new IdempotencyService(new InMemoryIdempotencyStore()),
      audit,
      realtime,
    });
    const dashboard = new JobDashboardService({ jobRepo, dlqRepo, scheduleRepo });

    const defaultQuotaConfig = {
      dailyQuotaLimit: 10000,
      reservedUploadQuota: 6000,
      circuitBreakerPercent: 85,
    };

    const ws1 = await workspaceRepo.createWorkspace({
      name: 'Live Studio',
      slug: 'live-studio',
      ownerId: 'user-owner',
      tier: SubscriptionTier.PRO,
      members: [{ userId: 'user-viewer', role: UserRole.VIEWER, joinedAt: new Date() }],
      quotaConfig: defaultQuotaConfig,
    });
    workspaceId = String(ws1._id);

    const ws2 = await workspaceRepo.createWorkspace({
      name: 'Isolated Studio',
      slug: 'isolated-studio',
      ownerId: 'user-outsider',
      tier: SubscriptionTier.STARTER,
      members: [{ userId: 'user-outsider', role: UserRole.OWNER, joinedAt: new Date() }],
      quotaConfig: defaultQuotaConfig,
    });
    otherWorkspaceId = String(ws2._id);

    viewerToken = signAccessToken({
      sub: 'user-viewer',
      email: 'viewer@studio.dev',
      role: UserRole.VIEWER,
    });
    outsiderToken = signAccessToken({
      sub: 'user-outsider',
      email: 'outsider@studio.dev',
      role: UserRole.OWNER,
    });

    const controller = new JobDashboardController({
      dashboard,
      lifecycle,
      dlq: dlqService,
      scheduler,
      realtime,
    });
    const guard = createRequireWorkspaceMember(workspaceRepo);

    app = express();
    app.use(requestIdMiddleware);
    app.use(express.json());
    app.use('/api/v1/jobs', createJobsRouter(controller, guard));
    app.use(errorMiddleware);

    await new Promise<void>((resolve) => {
      server = app.listen(0, () => {
        const addr = server!.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    realtime.closeAllStreams();
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = null;
    }
  });

  it('formats SSE frames/comments and distributes workspace events via RedisPubSubRealtimeBus', async () => {
    const frame = formatSseFrame({
      id: 'evt-10',
      type: RealtimeEventType.JOB_PROGRESS,
      workspaceId: 'ws-1',
      jobId: 'job-1',
      queueName: QueueName.VIDEO_UPLOAD,
      timestamp: '2026-12-02T18:00:00.000Z',
      data: { progressPercent: 65 },
    });
    expect(frame).toContain('id: evt-10\n');
    expect(frame).toContain('event: job.progress\n');
    expect(frame).toContain('"progressPercent":65');
    expect(formatSseComment('ping\nline')).toBe(': ping line\n\n');

    const filter = parseRealtimeEventFilter('job.progress, job.completed, bogus.type');
    expect(filter?.has(RealtimeEventType.JOB_PROGRESS)).toBe(true);
    expect(filter?.has(RealtimeEventType.JOB_COMPLETED)).toBe(true);
    expect(filter?.size).toBe(2);

    const mockPubSub = new MockRedisPubSubPair();
    const redisBus = new RedisPubSubRealtimeBus(mockPubSub, mockPubSub);

    const received: RealtimeEventEnvelope[] = [];
    const unsub = redisBus.subscribe('ws-redis', (evt) => received.push(evt));

    await redisBus.publish({
      id: 'r-1',
      type: RealtimeEventType.JOB_QUEUED,
      workspaceId: 'ws-redis',
      jobId: 'job-r1',
      timestamp: new Date().toISOString(),
      data: { queued: true },
    });
    await redisBus.publish({
      id: 'r-2',
      type: RealtimeEventType.JOB_COMPLETED,
      workspaceId: 'ws-redis',
      jobId: 'job-r1',
      timestamp: new Date().toISOString(),
      data: { completed: true },
    });

    expect(mockPubSub.subscribedChannels.has(REALTIME_REDIS_CHANNEL)).toBe(true);
    expect(received.map((e) => e.id)).toEqual(['r-1', 'r-2']);
    expect(redisBus.getReplayEventsSince('ws-redis', 'r-1').map((e) => e.id)).toEqual(['r-2']);
    unsub();
  });

  it('streams live job lifecycle, DLQ, and schedule SSE events over /api/v1/jobs/events with strict tenant isolation', async () => {
    const result = await readSseUntil(
      `${baseUrl}/api/v1/jobs/events`,
      {
        Authorization: `Bearer ${viewerToken}`,
        'x-workspace-id': workspaceId,
      },
      async () => {
        const job = await lifecycle.createTrackedJob({
          workspaceId,
          channelId: 'ch-1',
          queueName: QueueName.VIDEO_UPLOAD,
          jobName: 'video.upload',
          payload: { videoId: 'v-1' },
        });
        const jobId = String(job['id']);
        await lifecycle.markActive(jobId, 1);
        await lifecycle.reportProgress(jobId, 55, 'Uploading part 2/4');
        await lifecycle.markCompleted(jobId, { youtubeVideoId: 'yt-123' }, 420);

        // Emit on a different workspace: MUST NOT appear on ws1's stream
        await lifecycle.createTrackedJob({
          workspaceId: otherWorkspaceId,
          queueName: QueueName.AI_GENERATION,
          jobName: 'ai.script',
          payload: {},
        });

        const sched = await scheduler.createSchedule(workspaceId, {
          name: 'sse-sync',
          queueName: QueueName.CHANNEL_SYNC,
          jobName: 'channel.sync_all',
          cronExpression: '@hourly',
          timezone: 'UTC',
          payload: {},
          enabled: true,
        });
        await scheduler.triggerScheduleNow(workspaceId, String(sched['id']));
      },
      6,
    );

    expect(result.status).toBe(200);
    expect(result.contentType).toContain('text/event-stream');
    expect(result.cacheControl).toContain('no-cache');

    const frames = parseSseFrames(result.raw);
    expect(frames.map((f) => f.event)).toEqual([
      RealtimeEventType.JOB_QUEUED,
      RealtimeEventType.JOB_ACTIVE,
      RealtimeEventType.JOB_PROGRESS,
      RealtimeEventType.JOB_COMPLETED,
      RealtimeEventType.JOB_QUEUED,
      RealtimeEventType.SCHEDULE_TRIGGERED,
    ]);
    expect(frames.every((f) => f.data?.workspaceId === workspaceId)).toBe(true);
    expect(frames[2]?.data?.data['progressPercent']).toBe(55);
  });

  it('supports Last-Event-ID replay, queue/event filtering, per-job SSE streams, and RBAC rejection', async () => {
    const job1 = await lifecycle.createTrackedJob({
      workspaceId,
      queueName: QueueName.VIDEO_UPLOAD,
      jobName: 'video.upload',
      payload: { videoId: 'v-a' },
    });
    const job1Id = String(job1['id']);
    await lifecycle.markActive(job1Id, 1);
    await lifecycle.reportProgress(job1Id, 40, 'Halfway');
    await lifecycle.markCompleted(job1Id, { ok: true });

    // Reconnect since evt-2 (`job.active`) filtered to progress+completed -> receives evt-3 & evt-4 immediately
    const replayRes = await readSseUntil(
      `${baseUrl}/api/v1/jobs/${job1Id}/events?events=job.progress,job.completed`,
      {
        Authorization: `Bearer ${viewerToken}`,
        'x-workspace-id': workspaceId,
        'Last-Event-ID': 'evt-2',
      },
      async () => {},
      2,
    );

    const replayedFrames = parseSseFrames(replayRes.raw);
    expect(replayedFrames.map((f) => f.id)).toEqual(['evt-3', 'evt-4']);
    expect(replayedFrames.map((f) => f.event)).toEqual([
      RealtimeEventType.JOB_PROGRESS,
      RealtimeEventType.JOB_COMPLETED,
    ]);

    // Dead-letter & replay SSE emission
    const job2 = await lifecycle.createTrackedJob({
      workspaceId,
      queueName: QueueName.VIDEO_PUBLISH,
      jobName: 'video.publish',
      payload: { videoId: 'v-dlq' },
    });
    const dlqStreamRes = await readSseUntil(
      `${baseUrl}/api/v1/jobs/events?queueName=${QueueName.VIDEO_PUBLISH}`,
      {
        Authorization: `Bearer ${viewerToken}`,
        'x-workspace-id': workspaceId,
      },
      async () => {
        const archived = await dlqService.archiveFailedJob(jobRepo.jobs[1]!, {
          errorMessage: 'Transient 503 exhausted',
          errorCode: 'YOUTUBE_UNAVAILABLE',
          retryable: true,
          attemptsMade: 4,
        });
        await dlqService.replayEntry(workspaceId, String(archived.entry['id']));
      },
      3,
    );

    const dlqFrames = parseSseFrames(dlqStreamRes.raw);
    expect(dlqFrames.map((f) => f.event)).toEqual([
      RealtimeEventType.JOB_DEAD_LETTERED,
      RealtimeEventType.JOB_QUEUED,
      RealtimeEventType.DLQ_REPLAYED,
    ]);
    expect(dlqFrames[0]?.data?.jobId).toBe(String(job2['id']));

    // Outsider cannot open workspace SSE stream (403) and nonexistent jobId on /:jobId/events returns 404
    const forbiddenRes = await request(app)
      .get('/api/v1/jobs/events')
      .set('Authorization', `Bearer ${outsiderToken}`)
      .set('x-workspace-id', workspaceId);
    expect(forbiddenRes.status).toBe(403);

    const notFoundJobRes = await request(app)
      .get('/api/v1/jobs/nonexistent-job-id/events')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);
    expect(notFoundJobRes.status).toBe(404);
  });
});
