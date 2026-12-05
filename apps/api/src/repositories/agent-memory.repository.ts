import { type QueryFilter } from 'mongoose';
import {
  type AgentMemoryKind,
  type AgentMemoryScope,
  type AgentType,
  type ListAgentMemoriesQueryInput,
} from '@yt-studio/shared';
import { BaseRepository, type PaginatedResult } from './base.repository.js';
import {
  AgentMemoryModel,
  type IAgentMemoryDocument,
} from '../models/agent-memory.model.js';

export interface UpsertAgentMemoryRecord {
  workspaceId: string;
  channelId?: string;
  videoId?: string;
  agentType?: AgentType;
  scope: AgentMemoryScope;
  kind: AgentMemoryKind;
  key: string;
  content: string;
  importance: number;
  tags: string[];
  sourceRunId?: string;
  expiresAt?: Date;
  createdByUserId?: string;
}

export interface IAgentMemoryRepository {
  upsertMemory(data: UpsertAgentMemoryRecord): Promise<IAgentMemoryDocument>;
  findByIdInWorkspace(
    workspaceId: string,
    memoryId: string,
  ): Promise<IAgentMemoryDocument | null>;
  listByWorkspace(
    workspaceId: string,
    query?: Partial<ListAgentMemoriesQueryInput>,
  ): Promise<PaginatedResult<IAgentMemoryDocument>>;
  findRelevantForRun(params: {
    workspaceId: string;
    channelId?: string;
    videoId?: string;
    limit?: number;
  }): Promise<IAgentMemoryDocument[]>;
  recordAccess(workspaceId: string, memoryIds: readonly string[]): Promise<void>;
  softDeleteInWorkspace(
    workspaceId: string,
    memoryId: string,
  ): Promise<IAgentMemoryDocument | null>;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export class AgentMemoryRepository
  extends BaseRepository<IAgentMemoryDocument>
  implements IAgentMemoryRepository
{
  constructor() {
    super(AgentMemoryModel);
  }

  public async upsertMemory(
    data: UpsertAgentMemoryRecord,
  ): Promise<IAgentMemoryDocument> {
    const existing = await this.model
      .findOne({
        workspaceId: data.workspaceId,
        channelId: data.channelId,
        scope: data.scope,
        kind: data.kind,
        key: data.key,
        isDeleted: false,
      })
      .exec();

    if (existing) {
      existing.content = data.content;
      existing.importance = data.importance;
      existing.tags = data.tags;
      existing.agentType = data.agentType;
      existing.videoId = data.videoId;
      existing.sourceRunId = data.sourceRunId;
      existing.expiresAt = data.expiresAt;
      return existing.save();
    }

    return this.create({
      ...data,
      accessCount: 0,
      isDeleted: false,
    });
  }

  public async findByIdInWorkspace(
    workspaceId: string,
    memoryId: string,
  ): Promise<IAgentMemoryDocument | null> {
    return this.model.findOne({ _id: memoryId, workspaceId, isDeleted: false }).exec();
  }

  public async listByWorkspace(
    workspaceId: string,
    query: Partial<ListAgentMemoriesQueryInput> = {},
  ): Promise<PaginatedResult<IAgentMemoryDocument>> {
    const filter: QueryFilter<IAgentMemoryDocument> = {
      workspaceId,
      isDeleted: false,
      $or: [{ expiresAt: { $exists: false } }, { expiresAt: { $gt: new Date() } }],
    };

    if (query.channelId) filter.channelId = query.channelId;
    if (query.videoId) filter.videoId = query.videoId;
    if (query.agentType) filter.agentType = query.agentType;
    if (query.scope) filter.scope = query.scope;
    if (query.kind) filter.kind = query.kind;
    if (query.search) {
      const pattern = new RegExp(escapeRegex(query.search), 'i');
      filter.$and = [
        {
          $or: [{ key: pattern }, { content: pattern }, { tags: pattern }],
        },
      ];
    }

    return this.findMany(filter, {
      page: query.page,
      limit: query.limit,
      sort: { importance: -1, updatedAt: -1 },
    });
  }

  public async findRelevantForRun(params: {
    workspaceId: string;
    channelId?: string;
    videoId?: string;
    limit?: number;
  }): Promise<IAgentMemoryDocument[]> {
    const scopeClauses: QueryFilter<IAgentMemoryDocument>[] = [{ scope: 'WORKSPACE' }];
    if (params.channelId) {
      scopeClauses.push({ scope: 'CHANNEL', channelId: params.channelId });
    }
    if (params.videoId) {
      scopeClauses.push({ scope: 'VIDEO', videoId: params.videoId });
    }

    return this.model
      .find({
        workspaceId: params.workspaceId,
        isDeleted: false,
        $and: [
          { $or: scopeClauses },
          {
            $or: [{ expiresAt: { $exists: false } }, { expiresAt: { $gt: new Date() } }],
          },
        ],
      })
      .sort({ importance: -1, updatedAt: -1 })
      .limit(params.limit ?? 6)
      .exec();
  }

  public async recordAccess(
    workspaceId: string,
    memoryIds: readonly string[],
  ): Promise<void> {
    if (memoryIds.length === 0) return;
    await this.model
      .updateMany(
        { _id: { $in: memoryIds }, workspaceId, isDeleted: false },
        {
          $inc: { accessCount: 1 },
          $set: { lastAccessedAt: new Date() },
        },
      )
      .exec();
  }

  public async softDeleteInWorkspace(
    workspaceId: string,
    memoryId: string,
  ): Promise<IAgentMemoryDocument | null> {
    const existing = await this.findByIdInWorkspace(workspaceId, memoryId);
    if (!existing) {
      return null;
    }
    existing.isDeleted = true;
    existing.deletedAt = new Date();
    return existing.save();
  }
}

export const agentMemoryRepository = new AgentMemoryRepository();
