import { type QueryFilter } from 'mongoose';
import {
  AgentType,
  VideoPipelineStatus,
  type AiAuditStatus,
  type AiUsageBucketSummary,
  type AiUsageSummaryQueryInput,
  type CostMetrics,
  type ListAiAuditsQueryInput,
  type LlmProvider,
  type TokenUsage,
  type WorkspaceAiUsageSummary,
} from '@yt-studio/shared';
import { BaseRepository, type PaginatedResult } from './base.repository.js';
import {
  AiGenerationAuditModel,
  type IAiGenerationAuditDocument,
} from '../models/ai-generation-audit.model.js';

export interface CreateAiGenerationAuditRecord {
  workspaceId: string;
  channelId?: string;
  videoId?: string;
  agentType: AgentType;
  stage?: VideoPipelineStatus;
  provider: LlmProvider;
  modelName: string;
  promptSnapshot: string;
  completionOutput: string;
  structuredOutput?: Record<string, unknown>;
  tokenUsage: TokenUsage;
  costMetrics: CostMetrics;
  status: AiAuditStatus;
  errorMessage?: string;
}

export interface IAiGenerationAuditRepository {
  createAudit(data: CreateAiGenerationAuditRecord): Promise<IAiGenerationAuditDocument>;
  findByIdInWorkspace(
    workspaceId: string,
    auditId: string,
  ): Promise<IAiGenerationAuditDocument | null>;
  listByWorkspace(
    workspaceId: string,
    query?: Partial<ListAiAuditsQueryInput>,
  ): Promise<PaginatedResult<IAiGenerationAuditDocument>>;
  summarizeUsageInWorkspace(
    workspaceId: string,
    query?: Partial<AiUsageSummaryQueryInput>,
  ): Promise<WorkspaceAiUsageSummary>;
}

function emptyBucket(): AiUsageBucketSummary {
  return {
    calls: 0,
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
    costUsd: 0,
  };
}

function roundUsd(value: number): number {
  return Math.round(value * 100_000_000) / 100_000_000;
}

export function computeAiUsageSummaryFromDocs(
  docs: Array<
    Pick<
      IAiGenerationAuditDocument,
      | 'workspaceId'
      | 'channelId'
      | 'agentType'
      | 'provider'
      | 'tokenUsage'
      | 'costMetrics'
      | 'status'
      | 'createdAt'
      | 'isDeleted'
    >
  >,
  workspaceId: string,
  query: Partial<AiUsageSummaryQueryInput> = {},
  now: Date = new Date(),
): WorkspaceAiUsageSummary {
  const byProvider: Record<LlmProvider, AiUsageBucketSummary> = {
    gemini: emptyBucket(),
    openai: emptyBucket(),
    anthropic: emptyBucket(),
  };
  const byAgentType: Partial<Record<AgentType, AiUsageBucketSummary>> = {};

  let totalCalls = 0;
  let succeededCalls = 0;
  let failedCalls = 0;
  let totalPromptTokens = 0;
  let totalCompletionTokens = 0;
  let totalTokens = 0;
  let totalCostUsd = 0;
  let latencySumMs = 0;

  for (const doc of docs) {
    if (doc.workspaceId !== workspaceId || doc.isDeleted) continue;
    if (query.channelId && doc.channelId !== query.channelId) continue;
    if (query.agentType && doc.agentType !== query.agentType) continue;
    if (query.provider && doc.provider !== query.provider) continue;
    if (query.from && doc.createdAt && doc.createdAt < query.from) continue;
    if (query.to && doc.createdAt && doc.createdAt > query.to) continue;

    totalCalls += 1;
    if (doc.status === 'SUCCEEDED') succeededCalls += 1;
    else failedCalls += 1;

    const pTokens = doc.tokenUsage?.promptTokens ?? 0;
    const cTokens = doc.tokenUsage?.completionTokens ?? 0;
    const tTokens = doc.tokenUsage?.totalTokens ?? pTokens + cTokens;
    const cost = doc.costMetrics?.costUsd ?? 0;
    const latency = doc.costMetrics?.latencyMs ?? 0;

    totalPromptTokens += pTokens;
    totalCompletionTokens += cTokens;
    totalTokens += tTokens;
    totalCostUsd += cost;
    latencySumMs += latency;

    const provBucket = byProvider[doc.provider];
    if (provBucket) {
      provBucket.calls += 1;
      provBucket.promptTokens += pTokens;
      provBucket.completionTokens += cTokens;
      provBucket.totalTokens += tTokens;
      provBucket.costUsd = roundUsd(provBucket.costUsd + cost);
    }

    const agentBucket = byAgentType[doc.agentType] ?? emptyBucket();
    agentBucket.calls += 1;
    agentBucket.promptTokens += pTokens;
    agentBucket.completionTokens += cTokens;
    agentBucket.totalTokens += tTokens;
    agentBucket.costUsd = roundUsd(agentBucket.costUsd + cost);
    byAgentType[doc.agentType] = agentBucket;
  }

  return {
    workspaceId,
    generatedAt: now.toISOString(),
    totalCalls,
    succeededCalls,
    failedCalls,
    totalPromptTokens,
    totalCompletionTokens,
    totalTokens,
    totalCostUsd: roundUsd(totalCostUsd),
    avgLatencyMs: totalCalls > 0 ? Math.round(latencySumMs / totalCalls) : 0,
    byProvider,
    byAgentType,
  };
}

export class AiGenerationAuditRepository
  extends BaseRepository<IAiGenerationAuditDocument>
  implements IAiGenerationAuditRepository
{
  constructor() {
    super(AiGenerationAuditModel);
  }

  public async createAudit(
    data: CreateAiGenerationAuditRecord,
  ): Promise<IAiGenerationAuditDocument> {
    return this.create({
      ...data,
      isDeleted: false,
    });
  }

  public async findByIdInWorkspace(
    workspaceId: string,
    auditId: string,
  ): Promise<IAiGenerationAuditDocument | null> {
    return this.model.findOne({ _id: auditId, workspaceId, isDeleted: false }).exec();
  }

  public async listByWorkspace(
    workspaceId: string,
    query: Partial<ListAiAuditsQueryInput> = {},
  ): Promise<PaginatedResult<IAiGenerationAuditDocument>> {
    const filter: QueryFilter<IAiGenerationAuditDocument> = {
      workspaceId,
      isDeleted: false,
    };

    if (query.agentType) filter.agentType = query.agentType;
    if (query.provider) filter.provider = query.provider;
    if (query.channelId) filter.channelId = query.channelId;
    if (query.videoId) filter.videoId = query.videoId;
    if (query.status) filter.status = query.status;
    if (query.from || query.to) {
      const createdAt: Record<string, Date> = {};
      if (query.from) createdAt.$gte = query.from;
      if (query.to) createdAt.$lte = query.to;
      filter.createdAt = createdAt;
    }

    return this.findMany(filter, {
      page: query.page,
      limit: query.limit,
      sort: { createdAt: -1 },
    });
  }

  public async summarizeUsageInWorkspace(
    workspaceId: string,
    query: Partial<AiUsageSummaryQueryInput> = {},
  ): Promise<WorkspaceAiUsageSummary> {
    const filter: QueryFilter<IAiGenerationAuditDocument> = {
      workspaceId,
      isDeleted: false,
    };
    if (query.channelId) filter.channelId = query.channelId;
    if (query.agentType) filter.agentType = query.agentType;
    if (query.provider) filter.provider = query.provider;
    if (query.from || query.to) {
      const createdAt: Record<string, Date> = {};
      if (query.from) createdAt.$gte = query.from;
      if (query.to) createdAt.$lte = query.to;
      filter.createdAt = createdAt;
    }

    const docs = await this.model
      .find(filter, {
        workspaceId: 1,
        channelId: 1,
        agentType: 1,
        provider: 1,
        tokenUsage: 1,
        costMetrics: 1,
        status: 1,
        createdAt: 1,
        isDeleted: 1,
      })
      .exec();

    return computeAiUsageSummaryFromDocs(docs, workspaceId, query);
  }
}

export const aiGenerationAuditRepository = new AiGenerationAuditRepository();
