import {
  AuditAction,
  AuditTarget,
  QueueName,
  RealtimeEventType,
  type AlertSeverity,
  type ListDlqQueryInput,
  type ReplayDlqInput,
} from '@yt-studio/shared';
import { ConflictError, NotFoundError } from '../errors/app-error.js';
import { type IDeadLetterDocument } from '../models/dead-letter.model.js';
import { type IBackgroundJobDocument } from '../models/job.model.js';
import {
  deadLetterRepository,
  type IDeadLetterRepository,
} from '../repositories/dead-letter.repository.js';
import { jobRepository, type IJobRepository } from '../repositories/job.repository.js';
import {
  alertDispatcherService,
  type AlertDispatcherService,
} from './alert-dispatcher.service.js';
import { auditService, type IAuditService } from './audit.service.js';
import {
  jobLifecycleService,
  type JobLifecycleService,
} from './job-lifecycle.service.js';
import { realtimeService, type RealtimeService } from './realtime.service.js';
import { type WorkspaceAuditContext } from './workspace.service.js';

export type SerializedDeadLetter = Record<string, unknown>;

export interface ArchiveDeadLetterResult {
  entry: SerializedDeadLetter;
  alertDispatched: boolean;
  alertThrottled: boolean;
}

export interface ReplayDeadLetterResult {
  entry: SerializedDeadLetter;
  replayedJob: Record<string, unknown>;
}

const CRITICAL_QUEUES = new Set<QueueName>([
  QueueName.VIDEO_UPLOAD,
  QueueName.VIDEO_PUBLISH,
]);

function resolveSeverity(queueName: QueueName): AlertSeverity {
  return CRITICAL_QUEUES.has(queueName) ? 'CRITICAL' : 'WARNING';
}

function serializeEntry(doc: IDeadLetterDocument): SerializedDeadLetter {
  return (typeof doc.toJSON === 'function' ? doc.toJSON() : doc) as SerializedDeadLetter;
}

export class DeadLetterService {
  private readonly dlqRepo: IDeadLetterRepository;
  private readonly jobs: IJobRepository;
  private readonly lifecycle: JobLifecycleService;
  private readonly alerts: AlertDispatcherService;
  private readonly audit: IAuditService;
  private readonly realtime: RealtimeService;
  private readonly nowProvider: () => Date;

  constructor(deps?: {
    dlqRepo?: IDeadLetterRepository;
    jobRepo?: IJobRepository;
    lifecycle?: JobLifecycleService;
    alerts?: AlertDispatcherService;
    audit?: IAuditService;
    realtime?: RealtimeService;
    nowProvider?: () => Date;
  }) {
    this.dlqRepo = deps?.dlqRepo ?? deadLetterRepository;
    this.jobs = deps?.jobRepo ?? jobRepository;
    this.lifecycle = deps?.lifecycle ?? jobLifecycleService;
    this.alerts = deps?.alerts ?? alertDispatcherService;
    this.audit = deps?.audit ?? auditService;
    this.realtime = deps?.realtime ?? realtimeService;
    this.nowProvider = deps?.nowProvider ?? (() => new Date());
  }

  public async archiveFailedJob(
    jobDoc: IBackgroundJobDocument,
    failure: {
      errorMessage: string;
      errorCode: string;
      retryable: boolean;
      attemptsMade: number;
    },
    auditContext?: WorkspaceAuditContext,
  ): Promise<ArchiveDeadLetterResult> {
    const originalJobId = String(jobDoc._id);
    const now = this.nowProvider();

    await this.jobs.markDeadLettered(jobDoc.workspaceId, originalJobId);

    const entry = await this.dlqRepo.upsertEntry({
      workspaceId: jobDoc.workspaceId,
      channelId: jobDoc.channelId,
      originalJobId,
      queueName: jobDoc.queueName,
      jobName: jobDoc.jobName,
      payload: jobDoc.payload,
      errorMessage: failure.errorMessage,
      errorCode: failure.errorCode,
      retryable: failure.retryable,
      attemptsMade: failure.attemptsMade,
      attemptLogs: jobDoc.attemptLogs,
      deadLetteredAt: now,
    });

    const dlqId = String(entry._id);
    const alertOutcome = await this.alerts.notifyDeadLetter({
      dlqId,
      originalJobId,
      workspaceId: jobDoc.workspaceId,
      channelId: jobDoc.channelId,
      queueName: jobDoc.queueName,
      jobName: jobDoc.jobName,
      severity: resolveSeverity(jobDoc.queueName),
      errorCode: failure.errorCode,
      errorMessage: failure.errorMessage,
      attemptsMade: failure.attemptsMade,
      timestamp: now.toISOString(),
    });

    if (alertOutcome.deliveredAny) {
      await this.dlqRepo.markAlertDispatched(dlqId);
      entry.alertDispatched = true;
    }

    await this.audit.recordSafe({
      workspaceId: jobDoc.workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.CREATE,
      targetType: AuditTarget.WORKFLOW,
      targetId: dlqId,
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      newState: {
        originalJobId,
        queueName: jobDoc.queueName,
        errorCode: failure.errorCode,
        severity: resolveSeverity(jobDoc.queueName),
      },
      metadata: {
        event: 'JOB_MOVED_TO_DLQ',
        alertDispatched: alertOutcome.deliveredAny,
        alertThrottled: alertOutcome.throttled,
      },
    });

    await this.realtime.emitSafe({
      type: RealtimeEventType.JOB_DEAD_LETTERED,
      workspaceId: jobDoc.workspaceId,
      jobId: originalJobId,
      queueName: jobDoc.queueName,
      channelId: jobDoc.channelId,
      data: {
        dlqId,
        originalJobId,
        jobName: jobDoc.jobName,
        errorCode: failure.errorCode,
        errorMessage: failure.errorMessage,
        severity: resolveSeverity(jobDoc.queueName),
      },
    });

    return {
      entry: serializeEntry(entry),
      alertDispatched: alertOutcome.deliveredAny,
      alertThrottled: alertOutcome.throttled,
    };
  }

  public async replayEntry(
    workspaceId: string,
    dlqId: string,
    input: ReplayDlqInput = {},
    auditContext?: WorkspaceAuditContext,
  ): Promise<ReplayDeadLetterResult> {
    const existing = await this.dlqRepo.findByIdInWorkspace(workspaceId, dlqId);
    if (!existing) {
      throw new NotFoundError('Dead-letter entry not found in workspace');
    }
    if (existing.status === 'REPLAYED') {
      throw new ConflictError('Dead-letter entry has already been replayed');
    }
    if (existing.status === 'DISCARDED') {
      throw new ConflictError('Discarded dead-letter entries cannot be replayed');
    }

    const replayedJob = await this.lifecycle.requestManualRetry(
      workspaceId,
      existing.originalJobId,
      auditContext,
    );
    const replayedJobId = String(replayedJob['id'] ?? existing.originalJobId);

    const updated = await this.dlqRepo.markReplayed(
      workspaceId,
      dlqId,
      replayedJobId,
      auditContext?.actorUserId,
      input.note,
      this.nowProvider(),
    );

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.UPDATE,
      targetType: AuditTarget.WORKFLOW,
      targetId: dlqId,
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      previousState: { status: existing.status },
      newState: { status: 'REPLAYED', replayedJobId },
      metadata: { event: 'DLQ_JOB_REPLAYED', note: input.note },
    });

    await this.realtime.emitSafe({
      type: RealtimeEventType.DLQ_REPLAYED,
      workspaceId,
      jobId: replayedJobId,
      queueName: existing.queueName,
      channelId: existing.channelId,
      data: {
        dlqId,
        originalJobId: existing.originalJobId,
        replayedJobId,
        note: input.note,
      },
    });

    return {
      entry: serializeEntry(updated ?? existing),
      replayedJob,
    };
  }

  public async discardEntry(
    workspaceId: string,
    dlqId: string,
    note?: string,
    auditContext?: WorkspaceAuditContext,
  ): Promise<SerializedDeadLetter> {
    const existing = await this.dlqRepo.findByIdInWorkspace(workspaceId, dlqId);
    if (!existing) {
      throw new NotFoundError('Dead-letter entry not found in workspace');
    }

    const updated = await this.dlqRepo.markDiscarded(
      workspaceId,
      dlqId,
      auditContext?.actorUserId,
      note,
      this.nowProvider(),
    );

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.UPDATE,
      targetType: AuditTarget.WORKFLOW,
      targetId: dlqId,
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      previousState: { status: existing.status },
      newState: { status: 'DISCARDED' },
      metadata: { event: 'DLQ_JOB_DISCARDED', note },
    });

    await this.realtime.emitSafe({
      type: RealtimeEventType.DLQ_DISCARDED,
      workspaceId,
      jobId: existing.originalJobId,
      queueName: existing.queueName,
      channelId: existing.channelId,
      data: {
        dlqId,
        originalJobId: existing.originalJobId,
        note,
      },
    });

    return serializeEntry(updated ?? existing);
  }

  public async getEntry(workspaceId: string, dlqId: string): Promise<SerializedDeadLetter> {
    const existing = await this.dlqRepo.findByIdInWorkspace(workspaceId, dlqId);
    if (!existing) {
      throw new NotFoundError('Dead-letter entry not found in workspace');
    }
    return serializeEntry(existing);
  }

  public async listEntries(
    workspaceId: string,
    query: Partial<ListDlqQueryInput> = {},
  ): Promise<{
    entries: SerializedDeadLetter[];
    pagination: { total: number; page: number; limit: number; totalPages: number };
  }> {
    const page = await this.dlqRepo.listByWorkspace(workspaceId, query);
    return {
      entries: page.data.map(serializeEntry),
      pagination: {
        total: page.total,
        page: page.page,
        limit: page.limit,
        totalPages: page.totalPages,
      },
    };
  }
}

export const deadLetterService = new DeadLetterService();
