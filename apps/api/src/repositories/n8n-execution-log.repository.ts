import { type QueryFilter } from 'mongoose';
import {
  type ListN8nExecutionsQueryInput,
  type N8nExecutionMode,
  type N8nExecutionNodeLog,
  type N8nExecutionStatus,
} from '@yt-studio/shared';
import { BaseRepository, type PaginatedResult } from './base.repository.js';
import {
  N8nExecutionLogModel,
  type IN8nExecutionLogDocument,
} from '../models/n8n-execution-log.model.js';

export interface UpsertN8nExecutionLogRecord {
  workspaceId: string;
  workflowId: string;
  n8nWorkflowId: string;
  workflowName: string;
  n8nExecutionId: string;
  status: N8nExecutionStatus;
  mode: N8nExecutionMode;
  startedAt: Date;
  finishedAt?: Date;
  durationMs?: number;
  nodeLogs: N8nExecutionNodeLog[];
  summary?: string;
  errorMessage?: string;
  retriedFromExecutionId?: string;
  retryCount?: number;
  syncedAt: Date;
}

export interface ExecutionSummaryMetrics {
  total: number;
  succeeded: number;
  failed: number;
  running: number;
  averageDurationMs: number;
}

export interface IN8nExecutionLogRepository {
  upsertExecutionLog(
    data: UpsertN8nExecutionLogRecord,
  ): Promise<IN8nExecutionLogDocument>;
  findByIdInWorkspace(
    workspaceId: string,
    executionId: string,
  ): Promise<IN8nExecutionLogDocument | null>;
  listByWorkspace(
    workspaceId: string,
    query?: Partial<ListN8nExecutionsQueryInput>,
  ): Promise<PaginatedResult<IN8nExecutionLogDocument>>;
  getSummaryInWorkspace(
    workspaceId: string,
    workflowId?: string,
  ): Promise<ExecutionSummaryMetrics>;
}

export class N8nExecutionLogRepository
  extends BaseRepository<IN8nExecutionLogDocument>
  implements IN8nExecutionLogRepository
{
  constructor() {
    super(N8nExecutionLogModel);
  }

  public async upsertExecutionLog(
    data: UpsertN8nExecutionLogRecord,
  ): Promise<IN8nExecutionLogDocument> {
    const doc = await this.model
      .findOneAndUpdate(
        {
          workspaceId: data.workspaceId,
          n8nExecutionId: data.n8nExecutionId,
          isDeleted: false,
        },
        {
          $set: {
            ...data,
            isDeleted: false,
          },
        },
        { upsert: true, new: true },
      )
      .exec();

    return doc;
  }

  public async findByIdInWorkspace(
    workspaceId: string,
    executionId: string,
  ): Promise<IN8nExecutionLogDocument | null> {
    return this.model
      .findOne({ _id: executionId, workspaceId, isDeleted: false })
      .exec();
  }

  public async listByWorkspace(
    workspaceId: string,
    query: Partial<ListN8nExecutionsQueryInput> = {},
  ): Promise<PaginatedResult<IN8nExecutionLogDocument>> {
    const filter: QueryFilter<IN8nExecutionLogDocument> = {
      workspaceId,
      isDeleted: false,
    };

    if (query.workflowId) filter.workflowId = query.workflowId;
    if (query.status) filter.status = query.status;
    if (query.search?.trim()) {
      const regex = { $regex: query.search.trim(), $options: 'i' };
      filter.$or = [{ workflowName: regex }, { errorMessage: regex }, { n8nExecutionId: regex }];
    }

    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 20));
    const [data, total] = await Promise.all([
      this.model
        .find(filter)
        .sort({ startedAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .exec(),
      this.model.countDocuments(filter).exec(),
    ]);

    return {
      data,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  public async getSummaryInWorkspace(
    workspaceId: string,
    workflowId?: string,
  ): Promise<ExecutionSummaryMetrics> {
    const filter: QueryFilter<IN8nExecutionLogDocument> = {
      workspaceId,
      isDeleted: false,
    };
    if (workflowId) filter.workflowId = workflowId;

    const docs = await this.model
      .find(filter)
      .select({ status: 1, durationMs: 1 })
      .lean()
      .exec();

    const total = docs.length;
    const succeeded = docs.filter((d) => d.status === 'SUCCEEDED').length;
    const failed = docs.filter((d) => d.status === 'FAILED').length;
    const running = docs.filter(
      (d) => d.status === 'RUNNING' || d.status === 'WAITING',
    ).length;
    const durations = docs
      .map((d) => d.durationMs)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    const averageDurationMs =
      durations.length > 0
        ? Math.round(durations.reduce((s, v) => s + v, 0) / durations.length)
        : 0;

    return { total, succeeded, failed, running, averageDurationMs };
  }
}

export const n8nExecutionLogRepository = new N8nExecutionLogRepository();
