import crypto from 'node:crypto';
import { describe, it, expect, beforeEach } from 'vitest';
import {
  AuditAction,
  AuditTarget,
  BackoffStrategy,
  JobStatus,
  QueueName,
  type ListDlqQueryInput,
  type ListJobsQueryInput,
} from '@yt-studio/shared';
import {
  DeadLetterModel,
  type IDeadLetterDocument,
} from '../models/dead-letter.model.js';
import {
  type CreateDeadLetterRecord,
  type IDeadLetterRepository,
} from '../repositories/dead-letter.repository.js';
import {
  BackgroundJobModel,
  type IBackgroundJobDocument,
} from '../models/job.model.js';
import {
  computeObservabilityDetailsFromDocs,
  createEmptyJobStatusCounts,
  type CreateBackgroundJobRecord,
  type IJobRepository,
  type RecordJobAttemptFailureInput,
} from '../repositories/job.repository.js';
import { type PaginatedResult } from '../repositories/base.repository.js';
import { AuditLogModel, type IAuditLogDocument } from '../models/audit-log.model.js';
import {
  type AuditLogPage,
  type CreateAuditLogRecord,
  type IAuditLogRepository,
} from '../repositories/audit-log.repository.js';
import { AuditService } from '../services/audit.service.js';
import {
  AlertDispatcherService,
  LogAlertChannel,
  WebhookAlertChannel,
  type DlqAlertPayload,
} from '../services/alert-dispatcher.service.js';
import { JobLifecycleService } from '../services/job-lifecycle.service.js';
import { DeadLetterService } from '../services/dead-letter.service.js';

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
  public async findByIdInWorkspace(workspaceId: string, jobId: string) {
    return (
      this.jobs.find(
        (j) => String(j._id) === jobId && j.workspaceId === workspaceId && !j.isDeleted,
      ) ?? null
    );
  }
  public async findByIdempotencyKey() {
    return null;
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
  public async recordAttemptFailure(_id: string, _f: RecordJobAttemptFailureInput) {
    return null;
  }
  public async requeueForRetry(workspaceId: string, jobId: string, now: Date = new Date()) {
    const existing = await this.findByIdInWorkspace(workspaceId, jobId);
    if (!existing) return null;
    existing.status = JobStatus.QUEUED;
    existing.queuedAt = now;
    existing.nextRetryAt = undefined;
    existing.failedAt = undefined;
    if (existing.attemptsMade >= existing.retryPolicy.maxAttempts) {
      existing.retryPolicy = {
        ...existing.retryPolicy,
        maxAttempts: existing.attemptsMade + 1,
      };
    }
    return existing;
  }
  public async markCancelledInWorkspace() {
    return null;
  }
  public async markDeadLettered(workspaceId: string, jobId: string, now: Date = new Date()) {
    const existing = await this.findByIdInWorkspace(workspaceId, jobId);
    if (!existing) return null;
    existing.status = JobStatus.DEAD_LETTER;
    existing.failedAt = now;
    return existing;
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

class InMemoryDeadLetterRepository implements IDeadLetterRepository {
  public entries: IDeadLetterDocument[] = [];

  public async upsertEntry(data: CreateDeadLetterRecord): Promise<IDeadLetterDocument> {
    const existing = this.entries.find(
      (e) => e.originalJobId === data.originalJobId && !e.isDeleted,
    );
    if (existing) {
      existing.errorMessage = data.errorMessage;
      existing.errorCode = data.errorCode;
      existing.attemptsMade = data.attemptsMade;
      return existing;
    }

    const doc = new DeadLetterModel({
      ...data,
      status: 'PENDING_REVIEW',
      alertDispatched: data.alertDispatched ?? false,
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

  public async findByOriginalJobId(workspaceId: string, originalJobId: string) {
    return (
      this.entries.find(
        (e) =>
          e.workspaceId === workspaceId &&
          e.originalJobId === originalJobId &&
          !e.isDeleted,
      ) ?? null
    );
  }

  public async listByWorkspace(
    workspaceId: string,
    query: Partial<ListDlqQueryInput> = {},
  ): Promise<PaginatedResult<IDeadLetterDocument>> {
    const filtered = this.entries.filter((e) => {
      if (e.workspaceId !== workspaceId || e.isDeleted) return false;
      if (query.queueName && e.queueName !== query.queueName) return false;
      if (query.status && e.status !== query.status) return false;
      return true;
    });
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const start = (page - 1) * limit;
    return {
      data: filtered.slice(start, start + limit),
      total: filtered.length,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(filtered.length / limit)),
    };
  }

  public async markAlertDispatched(dlqId: string): Promise<void> {
    const doc = this.entries.find((e) => String(e._id) === dlqId);
    if (doc) doc.alertDispatched = true;
  }

  public async markReplayed(
    workspaceId: string,
    dlqId: string,
    replayedJobId: string,
    actorUserId?: string,
    note?: string,
    now: Date = new Date(),
  ) {
    const existing = await this.findByIdInWorkspace(workspaceId, dlqId);
    if (!existing) return null;
    existing.status = 'REPLAYED';
    existing.replayedJobId = replayedJobId;
    existing.resolvedByUserId = actorUserId;
    existing.resolvedAt = now;
    existing.resolutionNote = note;
    return existing;
  }

  public async markDiscarded(
    workspaceId: string,
    dlqId: string,
    actorUserId?: string,
    note?: string,
    now: Date = new Date(),
  ) {
    const existing = await this.findByIdInWorkspace(workspaceId, dlqId);
    if (!existing) return null;
    existing.status = 'DISCARDED';
    existing.resolvedByUserId = actorUserId;
    existing.resolvedAt = now;
    existing.resolutionNote = note;
    return existing;
  }

  public async countByStatusInWorkspace(workspaceId: string) {
    const entries = this.entries.filter((e) => e.workspaceId === workspaceId && !e.isDeleted);
    return {
      pendingReview: entries.filter((e) => e.status === 'PENDING_REVIEW').length,
      replayed: entries.filter((e) => e.status === 'REPLAYED').length,
      discarded: entries.filter((e) => e.status === 'DISCARDED').length,
      total: entries.length,
    };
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

describe('Phase 43: Dead-letter queue + alerts', () => {
  let jobRepo: InMemoryJobRepository;
  let dlqRepo: InMemoryDeadLetterRepository;
  let auditRepo: InMemoryAuditLogRepository;
  let nowMs: number;

  beforeEach(() => {
    jobRepo = new InMemoryJobRepository();
    dlqRepo = new InMemoryDeadLetterRepository();
    auditRepo = new InMemoryAuditLogRepository();
    nowMs = 1_760_000_000_000;
  });

  it('archives terminal failures into DLQ, marks job DEAD_LETTER, dispatches HMAC-signed CRITICAL/WARNING alerts, and logs audit', async () => {
    const webhookRequests: Array<{ sig: string; body: Record<string, unknown> }> = [];
    const signingSecret = 'super_secret_dlq_hmac_key_1234567890';

    const webhookChannel = new WebhookAlertChannel({
      webhookUrl: 'http://n8n.local/webhook/alerts',
      signingSecret,
      fetchFn: async (_url, init) => {
        const headers = new Headers(init?.headers);
        webhookRequests.push({
          sig: headers.get('x-ytstudio-signature') ?? '',
          body: JSON.parse(String(init?.body)) as Record<string, unknown>,
        });
        return new Response('{"ok":true}', { status: 200 });
      },
    });

    const alerts = new AlertDispatcherService({
      channels: [new LogAlertChannel(), webhookChannel],
      dedupeWindowMs: 60_000,
      nowProvider: () => nowMs,
    });
    const audit = new AuditService(auditRepo);
    const lifecycle = new JobLifecycleService({ jobRepo, audit });
    const dlqService = new DeadLetterService({
      dlqRepo,
      jobRepo,
      lifecycle,
      alerts,
      audit,
      nowProvider: () => new Date(nowMs),
    });

    const jobDoc = await jobRepo.createJob({
      workspaceId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      channelId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      queueName: QueueName.VIDEO_PUBLISH,
      jobName: 'publish.due',
      payload: { videoId: 'vid-1' },
      retryPolicy: {
        maxAttempts: 4,
        backoffStrategy: BackoffStrategy.EXPONENTIAL,
        baseDelayMs: 3000,
        maxDelayMs: 60_000,
        jitter: true,
      },
    });
    jobDoc.attemptsMade = 4;

    const archiveRes = await dlqService.archiveFailedJob(jobDoc, {
      errorMessage: 'YouTube rejected publishAt due to suspended account',
      errorCode: 'FORBIDDEN',
      retryable: false,
      attemptsMade: 4,
    });

    expect(archiveRes.alertDispatched).toBe(true);
    expect(archiveRes.alertThrottled).toBe(false);
    expect(archiveRes.entry['status']).toBe('PENDING_REVIEW');
    expect(jobDoc.status).toBe(JobStatus.DEAD_LETTER);

    expect(webhookRequests).toHaveLength(1);
    const sent = webhookRequests[0]!;
    expect(sent.body['eventType']).toBe('job.dead_lettered');
    const data = sent.body['data'] as DlqAlertPayload;
    expect(data.severity).toBe('CRITICAL');

    // Verify HMAC-SHA256 webhook signature integrity
    const unsigned = {
      eventId: sent.body['eventId'],
      eventType: sent.body['eventType'],
      workspaceId: sent.body['workspaceId'],
      channelId: sent.body['channelId'],
      data: sent.body['data'],
      timestamp: sent.body['timestamp'],
    };
    const expectedSig = crypto
      .createHmac('sha256', signingSecret)
      .update(JSON.stringify(unsigned))
      .digest('hex');
    expect(sent.sig).toBe(expectedSig);

    // Audit log recorded
    const dlqAudit = auditRepo.entries.find(
      (e) =>
        e.targetType === AuditTarget.WORKFLOW &&
        e.action === AuditAction.CREATE &&
        e.metadata?.['event'] === 'JOB_MOVED_TO_DLQ',
    );
    expect(dlqAudit).toBeDefined();
  });

  it('throttles burst alerts within dedupe window and replays or discards DLQ entries idempotently', async () => {
    let webhookCount = 0;
    const alerts = new AlertDispatcherService({
      channels: [
        new WebhookAlertChannel({
          webhookUrl: 'http://n8n.local/webhook/alerts',
          fetchFn: async () => {
            webhookCount += 1;
            return new Response('ok', { status: 200 });
          },
        }),
      ],
      dedupeWindowMs: 60_000,
      nowProvider: () => nowMs,
    });

    const audit = new AuditService(auditRepo);
    const lifecycle = new JobLifecycleService({ jobRepo, audit });
    const dlqService = new DeadLetterService({
      dlqRepo,
      jobRepo,
      lifecycle,
      alerts,
      audit,
      nowProvider: () => new Date(nowMs),
    });

    const job1 = await jobRepo.createJob({
      workspaceId: 'ws-dlq',
      queueName: QueueName.CHANNEL_SYNC,
      jobName: 'channel.sync',
      payload: {},
      retryPolicy: {
        maxAttempts: 3,
        backoffStrategy: BackoffStrategy.EXPONENTIAL,
        baseDelayMs: 3000,
        maxDelayMs: 60_000,
        jitter: true,
      },
    });
    const job2 = await jobRepo.createJob({
      workspaceId: 'ws-dlq',
      queueName: QueueName.CHANNEL_SYNC,
      jobName: 'channel.sync',
      payload: {},
      retryPolicy: {
        maxAttempts: 3,
        backoffStrategy: BackoffStrategy.EXPONENTIAL,
        baseDelayMs: 3000,
        maxDelayMs: 60_000,
        jitter: true,
      },
    });

    const res1 = await dlqService.archiveFailedJob(job1, {
      errorMessage: '502 Bad Gateway',
      errorCode: 'UPSTREAM_502',
      retryable: true,
      attemptsMade: 3,
    });
    const res2 = await dlqService.archiveFailedJob(job2, {
      errorMessage: '502 Bad Gateway',
      errorCode: 'UPSTREAM_502',
      retryable: true,
      attemptsMade: 3,
    });

    // Second identical burst alert within 60s window is throttled
    expect(res1.alertDispatched).toBe(true);
    expect(res2.alertThrottled).toBe(true);
    expect(webhookCount).toBe(1);

    // Advance past 60s window -> alert bursts resume cleanly
    nowMs += 61_000;
    const job3 = await jobRepo.createJob({
      workspaceId: 'ws-dlq',
      queueName: QueueName.CHANNEL_SYNC,
      jobName: 'channel.sync',
      payload: {},
      retryPolicy: {
        maxAttempts: 3,
        backoffStrategy: BackoffStrategy.EXPONENTIAL,
        baseDelayMs: 3000,
        maxDelayMs: 60_000,
        jitter: true,
      },
    });
    await dlqService.archiveFailedJob(job3, {
      errorMessage: '502 Bad Gateway',
      errorCode: 'UPSTREAM_502',
      retryable: true,
      attemptsMade: 3,
    });
    expect(webhookCount).toBe(2);

    // Replay first DLQ entry -> re-queues original job and rejects second replay cleanly
    const dlqId1 = res1.entry['id'] as string;
    const replayed = await dlqService.replayEntry('ws-dlq', dlqId1, {
      note: 'Transient outage resolved',
    });
    expect(replayed.entry['status']).toBe('REPLAYED');
    expect(replayed.replayedJob['status']).toBe(JobStatus.QUEUED);

    await expect(dlqService.replayEntry('ws-dlq', dlqId1)).rejects.toThrow(
      /already been replayed/,
    );

    // Discard second DLQ entry
    const dlqId2 = res2.entry['id'] as string;
    const discarded = await dlqService.discardEntry('ws-dlq', dlqId2, 'Duplicate run');
    expect(discarded['status']).toBe('DISCARDED');

    // Filtered listing returns PENDING_REVIEW entry (job3)
    const pendingList = await dlqService.listEntries('ws-dlq', { status: 'PENDING_REVIEW' });
    expect(pendingList.entries).toHaveLength(1);
    expect(pendingList.pagination.total).toBe(1);
  });
});
