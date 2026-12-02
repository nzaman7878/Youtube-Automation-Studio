import { type QueryFilter } from 'mongoose';
import {
  QueueName,
  type JobAttemptLog,
  type ListDlqQueryInput,
} from '@yt-studio/shared';
import { BaseRepository, type PaginatedResult } from './base.repository.js';
import {
  DeadLetterModel,
  type IDeadLetterDocument,
} from '../models/dead-letter.model.js';

export interface CreateDeadLetterRecord {
  workspaceId: string;
  channelId?: string;
  originalJobId: string;
  queueName: QueueName;
  jobName: string;
  payload: Record<string, unknown>;
  errorMessage: string;
  errorCode: string;
  retryable: boolean;
  attemptsMade: number;
  attemptLogs: JobAttemptLog[];
  alertDispatched?: boolean;
  deadLetteredAt?: Date;
}

export interface DeadLetterStatusSummary {
  pendingReview: number;
  replayed: number;
  discarded: number;
  total: number;
}

export interface IDeadLetterRepository {
  upsertEntry(data: CreateDeadLetterRecord): Promise<IDeadLetterDocument>;
  findByIdInWorkspace(
    workspaceId: string,
    dlqId: string,
  ): Promise<IDeadLetterDocument | null>;
  findByOriginalJobId(
    workspaceId: string,
    originalJobId: string,
  ): Promise<IDeadLetterDocument | null>;
  listByWorkspace(
    workspaceId: string,
    query?: Partial<ListDlqQueryInput>,
  ): Promise<PaginatedResult<IDeadLetterDocument>>;
  countByStatusInWorkspace(workspaceId: string): Promise<DeadLetterStatusSummary>;
  markAlertDispatched(dlqId: string): Promise<void>;
  markReplayed(
    workspaceId: string,
    dlqId: string,
    replayedJobId: string,
    actorUserId?: string,
    note?: string,
    now?: Date,
  ): Promise<IDeadLetterDocument | null>;
  markDiscarded(
    workspaceId: string,
    dlqId: string,
    actorUserId?: string,
    note?: string,
    now?: Date,
  ): Promise<IDeadLetterDocument | null>;
}

export class DeadLetterRepository
  extends BaseRepository<IDeadLetterDocument>
  implements IDeadLetterRepository
{
  constructor() {
    super(DeadLetterModel);
  }

  public async upsertEntry(
    data: CreateDeadLetterRecord,
  ): Promise<IDeadLetterDocument> {
    const existing = await this.model
      .findOne({ originalJobId: data.originalJobId, isDeleted: false })
      .exec();

    if (existing) {
      existing.errorMessage = data.errorMessage;
      existing.errorCode = data.errorCode;
      existing.retryable = data.retryable;
      existing.attemptsMade = data.attemptsMade;
      existing.attemptLogs = data.attemptLogs;
      existing.deadLetteredAt = data.deadLetteredAt ?? existing.deadLetteredAt;
      return existing.save();
    }

    return this.create({
      workspaceId: data.workspaceId,
      channelId: data.channelId,
      originalJobId: data.originalJobId,
      queueName: data.queueName,
      jobName: data.jobName,
      payload: data.payload,
      errorMessage: data.errorMessage,
      errorCode: data.errorCode,
      retryable: data.retryable,
      attemptsMade: data.attemptsMade,
      attemptLogs: data.attemptLogs,
      status: 'PENDING_REVIEW',
      alertDispatched: data.alertDispatched ?? false,
      deadLetteredAt: data.deadLetteredAt ?? new Date(),
      isDeleted: false,
    });
  }

  public async findByIdInWorkspace(
    workspaceId: string,
    dlqId: string,
  ): Promise<IDeadLetterDocument | null> {
    return this.model.findOne({ _id: dlqId, workspaceId, isDeleted: false }).exec();
  }

  public async findByOriginalJobId(
    workspaceId: string,
    originalJobId: string,
  ): Promise<IDeadLetterDocument | null> {
    return this.model
      .findOne({ workspaceId, originalJobId, isDeleted: false })
      .exec();
  }

  public async listByWorkspace(
    workspaceId: string,
    query: Partial<ListDlqQueryInput> = {},
  ): Promise<PaginatedResult<IDeadLetterDocument>> {
    const filter: QueryFilter<IDeadLetterDocument> = {
      workspaceId,
      isDeleted: false,
    };

    if (query.queueName) {
      filter.queueName = query.queueName;
    }
    if (query.status) {
      filter.status = query.status;
    }

    return this.findMany(filter, {
      page: query.page,
      limit: query.limit,
      sort: { deadLetteredAt: -1, createdAt: -1 },
    });
  }

  public async markAlertDispatched(dlqId: string): Promise<void> {
    await this.model
      .findByIdAndUpdate(dlqId, { $set: { alertDispatched: true } })
      .exec();
  }

  public async markReplayed(
    workspaceId: string,
    dlqId: string,
    replayedJobId: string,
    actorUserId?: string,
    note?: string,
    now: Date = new Date(),
  ): Promise<IDeadLetterDocument | null> {
    const existing = await this.findByIdInWorkspace(workspaceId, dlqId);
    if (!existing) {
      return null;
    }

    existing.status = 'REPLAYED';
    existing.replayedJobId = replayedJobId;
    existing.resolvedByUserId = actorUserId;
    existing.resolvedAt = now;
    existing.resolutionNote = note;
    return existing.save();
  }

  public async markDiscarded(
    workspaceId: string,
    dlqId: string,
    actorUserId?: string,
    note?: string,
    now: Date = new Date(),
  ): Promise<IDeadLetterDocument | null> {
    const existing = await this.findByIdInWorkspace(workspaceId, dlqId);
    if (!existing) {
      return null;
    }

    existing.status = 'DISCARDED';
    existing.resolvedByUserId = actorUserId;
    existing.resolvedAt = now;
    existing.resolutionNote = note;
    return existing.save();
  }

  public async countByStatusInWorkspace(
    workspaceId: string,
  ): Promise<DeadLetterStatusSummary> {
    const rows = await this.model
      .aggregate<{ _id: 'PENDING_REVIEW' | 'REPLAYED' | 'DISCARDED'; count: number }>([
        { $match: { workspaceId, isDeleted: false } },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ])
      .exec();

    const summary: DeadLetterStatusSummary = {
      pendingReview: 0,
      replayed: 0,
      discarded: 0,
      total: 0,
    };

    for (const row of rows) {
      const count = row.count ?? 0;
      summary.total += count;
      if (row._id === 'PENDING_REVIEW') summary.pendingReview += count;
      if (row._id === 'REPLAYED') summary.replayed += count;
      if (row._id === 'DISCARDED') summary.discarded += count;
    }

    return summary;
  }
}

export const deadLetterRepository = new DeadLetterRepository();
