import { type QueryFilter } from 'mongoose';
import {
  type ListN8nWorkflowsQueryInput,
  type N8nWorkflowBlueprint,
  type WebhookEventType,
} from '@yt-studio/shared';
import { BaseRepository, type PaginatedResult } from './base.repository.js';
import {
  N8nWorkflowModel,
  type IN8nWorkflowDocument,
  type N8nWorkflowSyncStatus,
  type N8nWorkflowVersionRecord,
} from '../models/n8n-workflow.model.js';

export interface CreateN8nWorkflowRecord {
  workspaceId: string;
  channelId?: string;
  n8nWorkflowId: string;
  name: string;
  templateId?: string;
  webhookPath?: string;
  triggerEvents: WebhookEventType[];
  triggerSubscriptionId?: string;
  active: boolean;
  nodeCount: number;
  nodesSummary: Array<{ name: string; type: string }>;
  blueprintSnapshot: N8nWorkflowBlueprint;
  currentVersion?: number;
  versions?: N8nWorkflowVersionRecord[];
  syncStatus: N8nWorkflowSyncStatus;
  lastSyncedAt?: Date;
  createdByUserId?: string;
}

export interface UpdateN8nWorkflowPatch {
  name?: string;
  active?: boolean;
  webhookPath?: string;
  triggerEvents?: WebhookEventType[];
  triggerSubscriptionId?: string;
  nodeCount?: number;
  nodesSummary?: Array<{ name: string; type: string }>;
  blueprintSnapshot?: N8nWorkflowBlueprint;
  currentVersion?: number;
  versions?: N8nWorkflowVersionRecord[];
  syncStatus?: N8nWorkflowSyncStatus;
  lastSyncedAt?: Date;
}

export interface IN8nWorkflowRepository {
  createWorkflow(data: CreateN8nWorkflowRecord): Promise<IN8nWorkflowDocument>;
  findByIdInWorkspace(
    workspaceId: string,
    workflowId: string,
  ): Promise<IN8nWorkflowDocument | null>;
  findByN8nIdInWorkspace(
    workspaceId: string,
    n8nWorkflowId: string,
  ): Promise<IN8nWorkflowDocument | null>;
  countInWorkspace(workspaceId: string): Promise<number>;
  listByWorkspace(
    workspaceId: string,
    query?: Partial<ListN8nWorkflowsQueryInput>,
  ): Promise<PaginatedResult<IN8nWorkflowDocument>>;
  updateInWorkspace(
    workspaceId: string,
    workflowId: string,
    patch: UpdateN8nWorkflowPatch,
  ): Promise<IN8nWorkflowDocument | null>;
  softDeleteInWorkspace(
    workspaceId: string,
    workflowId: string,
  ): Promise<IN8nWorkflowDocument | null>;
}

export class N8nWorkflowRepository
  extends BaseRepository<IN8nWorkflowDocument>
  implements IN8nWorkflowRepository
{
  constructor() {
    super(N8nWorkflowModel);
  }

  public async createWorkflow(
    data: CreateN8nWorkflowRecord,
  ): Promise<IN8nWorkflowDocument> {
    return this.create({
      ...data,
      currentVersion: data.currentVersion ?? 1,
      versions: data.versions ?? [],
      isDeleted: false,
    });
  }

  public async findByIdInWorkspace(
    workspaceId: string,
    workflowId: string,
  ): Promise<IN8nWorkflowDocument | null> {
    return this.model
      .findOne({ _id: workflowId, workspaceId, isDeleted: false })
      .exec();
  }

  public async findByN8nIdInWorkspace(
    workspaceId: string,
    n8nWorkflowId: string,
  ): Promise<IN8nWorkflowDocument | null> {
    return this.model
      .findOne({ workspaceId, n8nWorkflowId, isDeleted: false })
      .exec();
  }

  public async countInWorkspace(workspaceId: string): Promise<number> {
    return this.model.countDocuments({ workspaceId, isDeleted: false }).exec();
  }

  public async listByWorkspace(
    workspaceId: string,
    query: Partial<ListN8nWorkflowsQueryInput> = {},
  ): Promise<PaginatedResult<IN8nWorkflowDocument>> {
    const filter: QueryFilter<IN8nWorkflowDocument> = {
      workspaceId,
      isDeleted: false,
    };

    if (query.channelId) filter.channelId = query.channelId;
    if (query.templateId) filter.templateId = query.templateId;
    if (query.active !== undefined) filter.active = query.active;
    if (query.search?.trim()) {
      filter.name = { $regex: query.search.trim(), $options: 'i' };
    }

    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 20));
    const [data, total] = await Promise.all([
      this.model
        .find(filter)
        .sort({ createdAt: -1 })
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

  public async updateInWorkspace(
    workspaceId: string,
    workflowId: string,
    patch: UpdateN8nWorkflowPatch,
  ): Promise<IN8nWorkflowDocument | null> {
    return this.model
      .findOneAndUpdate(
        { _id: workflowId, workspaceId, isDeleted: false },
        { $set: patch },
        { new: true },
      )
      .exec();
  }

  public async softDeleteInWorkspace(
    workspaceId: string,
    workflowId: string,
  ): Promise<IN8nWorkflowDocument | null> {
    return this.model
      .findOneAndUpdate(
        { _id: workflowId, workspaceId, isDeleted: false },
        { $set: { isDeleted: true, active: false, deletedAt: new Date() } },
        { new: true },
      )
      .exec();
  }
}

export const n8nWorkflowRepository = new N8nWorkflowRepository();
