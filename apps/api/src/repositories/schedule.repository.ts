import { type QueryFilter } from 'mongoose';
import {
  QueueName,
  type ListScheduledTasksQueryInput,
} from '@yt-studio/shared';
import { BaseRepository, type PaginatedResult } from './base.repository.js';
import {
  ScheduledTaskModel,
  type IScheduledTaskDocument,
} from '../models/schedule.model.js';

export interface CreateScheduledTaskRecord {
  workspaceId: string;
  channelId?: string;
  name: string;
  queueName: QueueName;
  jobName: string;
  cronExpression: string;
  timezone: string;
  payload: Record<string, unknown>;
  enabled: boolean;
  nextRunAt: Date;
}

export interface UpdateScheduledTaskPatch {
  name?: string;
  cronExpression?: string;
  timezone?: string;
  payload?: Record<string, unknown>;
  enabled?: boolean;
  nextRunAt?: Date;
}

export interface RecordScheduleExecutionInput {
  executedAt: Date;
  nextRunAt: Date;
  lastJobId?: string;
  lastError?: string;
}

export interface ScheduleEnabledSummary {
  enabled: number;
  disabled: number;
  total: number;
}

export interface IScheduledTaskRepository {
  createTask(data: CreateScheduledTaskRecord): Promise<IScheduledTaskDocument>;
  findByIdInWorkspace(
    workspaceId: string,
    scheduleId: string,
  ): Promise<IScheduledTaskDocument | null>;
  findByNameInWorkspace(
    workspaceId: string,
    name: string,
  ): Promise<IScheduledTaskDocument | null>;
  listByWorkspace(
    workspaceId: string,
    query?: Partial<ListScheduledTasksQueryInput>,
  ): Promise<PaginatedResult<IScheduledTaskDocument>>;
  countEnabledSummaryInWorkspace(workspaceId: string): Promise<ScheduleEnabledSummary>;
  updateTaskInWorkspace(
    workspaceId: string,
    scheduleId: string,
    patch: UpdateScheduledTaskPatch,
  ): Promise<IScheduledTaskDocument | null>;
  findDueTasks(asOf: Date, workspaceId?: string): Promise<IScheduledTaskDocument[]>;
  recordExecution(
    scheduleId: string,
    execution: RecordScheduleExecutionInput,
  ): Promise<IScheduledTaskDocument | null>;
  softDeleteInWorkspace(
    workspaceId: string,
    scheduleId: string,
  ): Promise<IScheduledTaskDocument | null>;
}

export class ScheduledTaskRepository
  extends BaseRepository<IScheduledTaskDocument>
  implements IScheduledTaskRepository
{
  constructor() {
    super(ScheduledTaskModel);
  }

  public async createTask(
    data: CreateScheduledTaskRecord,
  ): Promise<IScheduledTaskDocument> {
    return this.create({
      ...data,
      runCount: 0,
      isDeleted: false,
    });
  }

  public async findByIdInWorkspace(
    workspaceId: string,
    scheduleId: string,
  ): Promise<IScheduledTaskDocument | null> {
    return this.model
      .findOne({ _id: scheduleId, workspaceId, isDeleted: false })
      .exec();
  }

  public async findByNameInWorkspace(
    workspaceId: string,
    name: string,
  ): Promise<IScheduledTaskDocument | null> {
    return this.model.findOne({ workspaceId, name, isDeleted: false }).exec();
  }

  public async listByWorkspace(
    workspaceId: string,
    query: Partial<ListScheduledTasksQueryInput> = {},
  ): Promise<PaginatedResult<IScheduledTaskDocument>> {
    const filter: QueryFilter<IScheduledTaskDocument> = {
      workspaceId,
      isDeleted: false,
    };
    if (query.queueName) {
      filter.queueName = query.queueName;
    }
    if (query.enabled !== undefined) {
      filter.enabled = query.enabled;
    }

    return this.findMany(filter, {
      page: query.page,
      limit: query.limit,
      sort: { nextRunAt: 1, createdAt: -1 },
    });
  }

  public async updateTaskInWorkspace(
    workspaceId: string,
    scheduleId: string,
    patch: UpdateScheduledTaskPatch,
  ): Promise<IScheduledTaskDocument | null> {
    const existing = await this.findByIdInWorkspace(workspaceId, scheduleId);
    if (!existing) {
      return null;
    }

    if (patch.name !== undefined) existing.name = patch.name;
    if (patch.cronExpression !== undefined) existing.cronExpression = patch.cronExpression;
    if (patch.timezone !== undefined) existing.timezone = patch.timezone;
    if (patch.payload !== undefined) existing.payload = patch.payload;
    if (patch.enabled !== undefined) existing.enabled = patch.enabled;
    if (patch.nextRunAt !== undefined) existing.nextRunAt = patch.nextRunAt;

    return existing.save();
  }

  public async findDueTasks(
    asOf: Date,
    workspaceId?: string,
  ): Promise<IScheduledTaskDocument[]> {
    const filter: QueryFilter<IScheduledTaskDocument> = {
      enabled: true,
      isDeleted: false,
      nextRunAt: { $lte: asOf },
    };
    if (workspaceId) {
      filter.workspaceId = workspaceId;
    }

    return this.model.find(filter).sort({ nextRunAt: 1 }).exec();
  }

  public async recordExecution(
    scheduleId: string,
    execution: RecordScheduleExecutionInput,
  ): Promise<IScheduledTaskDocument | null> {
    const existing = await this.model
      .findOne({ _id: scheduleId, isDeleted: false })
      .exec();
    if (!existing) {
      return null;
    }

    existing.lastRunAt = execution.executedAt;
    existing.nextRunAt = execution.nextRunAt;
    existing.runCount += 1;
    if (execution.lastJobId !== undefined) {
      existing.lastJobId = execution.lastJobId;
    }
    existing.lastError = execution.lastError;
    return existing.save();
  }

  public async softDeleteInWorkspace(
    workspaceId: string,
    scheduleId: string,
  ): Promise<IScheduledTaskDocument | null> {
    const existing = await this.findByIdInWorkspace(workspaceId, scheduleId);
    if (!existing) {
      return null;
    }
    existing.isDeleted = true;
    existing.enabled = false;
    existing.deletedAt = new Date();
    return existing.save();
  }

  public async countEnabledSummaryInWorkspace(
    workspaceId: string,
  ): Promise<ScheduleEnabledSummary> {
    const rows = await this.model
      .aggregate<{ _id: boolean; count: number }>([
        { $match: { workspaceId, isDeleted: false } },
        { $group: { _id: '$enabled', count: { $sum: 1 } } },
      ])
      .exec();

    const summary: ScheduleEnabledSummary = { enabled: 0, disabled: 0, total: 0 };
    for (const row of rows) {
      const count = row.count ?? 0;
      summary.total += count;
      if (row._id) {
        summary.enabled += count;
      } else {
        summary.disabled += count;
      }
    }

    return summary;
  }
}

export const scheduledTaskRepository = new ScheduledTaskRepository();
