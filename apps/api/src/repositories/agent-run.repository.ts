import { type QueryFilter } from 'mongoose';
import {
  AgentType,
  VideoPipelineStatus,
  type AgentRunStatus,
  type AgentStepTrace,
  type ApprovalReviewMetadata,
  type GuardrailEvaluationResult,
  type ListAgentRunsQueryInput,
  type TokenUsage,
} from '@yt-studio/shared';
import { BaseRepository, type PaginatedResult } from './base.repository.js';
import { AgentRunModel, type IAgentRunDocument } from '../models/agent-run.model.js';

export interface CreateAgentRunRecord {
  workspaceId: string;
  channelId?: string;
  videoId?: string;
  agentType: AgentType;
  stage?: VideoPipelineStatus;
  threadId: string;
  checkpointThreadKey: string;
  status: AgentRunStatus;
  input: Record<string, unknown>;
  output?: Record<string, unknown>;
  rawOutput: string;
  stepTraces: AgentStepTrace[];
  tokenUsage: TokenUsage;
  costUsd: number;
  durationMs: number;
  errorMessage?: string;
  approval?: ApprovalReviewMetadata;
  guardrails?: GuardrailEvaluationResult;
  createdByUserId?: string;
}

export interface UpdateAgentRunApprovalPatch {
  status: AgentRunStatus;
  output?: Record<string, unknown>;
  stepTraces?: AgentStepTrace[];
  approval: ApprovalReviewMetadata;
}

export interface IAgentRunRepository {
  createRun(data: CreateAgentRunRecord): Promise<IAgentRunDocument>;
  findByIdInWorkspace(
    workspaceId: string,
    runId: string,
  ): Promise<IAgentRunDocument | null>;
  listByWorkspace(
    workspaceId: string,
    query?: Partial<ListAgentRunsQueryInput>,
  ): Promise<PaginatedResult<IAgentRunDocument>>;
  updateApprovalDecision?(
    workspaceId: string,
    runId: string,
    patch: UpdateAgentRunApprovalPatch,
  ): Promise<IAgentRunDocument | null>;
}

export class AgentRunRepository
  extends BaseRepository<IAgentRunDocument>
  implements IAgentRunRepository
{
  constructor() {
    super(AgentRunModel);
  }

  public async createRun(data: CreateAgentRunRecord): Promise<IAgentRunDocument> {
    return this.create({
      ...data,
      isDeleted: false,
    });
  }

  public async findByIdInWorkspace(
    workspaceId: string,
    runId: string,
  ): Promise<IAgentRunDocument | null> {
    return this.model.findOne({ _id: runId, workspaceId, isDeleted: false }).exec();
  }

  public async listByWorkspace(
    workspaceId: string,
    query: Partial<ListAgentRunsQueryInput> = {},
  ): Promise<PaginatedResult<IAgentRunDocument>> {
    const filter: QueryFilter<IAgentRunDocument> = {
      workspaceId,
      isDeleted: false,
    };

    if (query.agentType) filter.agentType = query.agentType;
    if (query.status) filter.status = query.status;
    if (query.channelId) filter.channelId = query.channelId;
    if (query.videoId) filter.videoId = query.videoId;
    if (query.threadId) filter.threadId = query.threadId;

    return this.findMany(filter, {
      page: query.page,
      limit: query.limit,
      sort: { createdAt: -1 },
    });
  }

  public async updateApprovalDecision(
    workspaceId: string,
    runId: string,
    patch: UpdateAgentRunApprovalPatch,
  ): Promise<IAgentRunDocument | null> {
    const existing = await this.findByIdInWorkspace(workspaceId, runId);
    if (!existing) {
      return null;
    }

    existing.status = patch.status;
    if (patch.output !== undefined) {
      existing.output = patch.output;
    }
    if (patch.stepTraces !== undefined) {
      existing.stepTraces = patch.stepTraces;
    }
    existing.approval = patch.approval;
    return existing.save();
  }
}

export const agentRunRepository = new AgentRunRepository();
