import {
  DEFAULT_LLM_MODELS,
  LLM_MODEL_PRICING,
  type AiUsageSummaryQueryInput,
  type ListAiAuditsQueryInput,
  type WorkspaceAiUsageSummary,
} from '@yt-studio/shared';
import {
  LlmClientRouter,
  createLlmRouterFromConfig,
  type LlmGenerateRequest,
  type LlmGenerateResponse,
  type LlmInvocationAuditRecord,
  type LlmInvocationContext,
  type LlmProviderStatusSnapshot,
} from '@yt-studio/agents';
import { config } from '../config.js';
import { NotFoundError } from '../errors/app-error.js';
import { logger } from '../logger/index.js';
import { type IAiGenerationAuditDocument } from '../models/ai-generation-audit.model.js';
import {
  aiGenerationAuditRepository,
  type IAiGenerationAuditRepository,
} from '../repositories/ai-generation-audit.repository.js';

export type SerializedAiAudit = Record<string, unknown>;

function serializeAudit(doc: IAiGenerationAuditDocument): SerializedAiAudit {
  return (typeof doc.toJSON === 'function' ? doc.toJSON() : doc) as SerializedAiAudit;
}

export class LlmCostTrackingService {
  private readonly router: LlmClientRouter;
  private readonly auditRepo: IAiGenerationAuditRepository;

  constructor(deps?: {
    router?: LlmClientRouter;
    auditRepo?: IAiGenerationAuditRepository;
  }) {
    this.auditRepo = deps?.auditRepo ?? aiGenerationAuditRepository;
    this.router =
      deps?.router ??
      createLlmRouterFromConfig(config, {
        onAuditRecord: async (record) => {
          await this.persistAuditSafe(record);
        },
      });
  }

  public getRouter(): LlmClientRouter {
    return this.router;
  }

  public async persistAuditRecord(
    record: LlmInvocationAuditRecord,
  ): Promise<IAiGenerationAuditDocument> {
    return this.auditRepo.createAudit({
      workspaceId: record.workspaceId,
      channelId: record.channelId,
      videoId: record.videoId,
      agentType: record.agentType,
      stage: record.stage,
      provider: record.provider,
      modelName: record.model,
      promptSnapshot: record.promptSnapshot,
      completionOutput: record.completionOutput,
      structuredOutput: record.structuredOutput,
      tokenUsage: record.tokenUsage,
      costMetrics: {
        costUsd: record.costUsd,
        latencyMs: record.latencyMs,
      },
      status: record.status,
      errorMessage: record.errorMessage,
    });
  }

  public async persistAuditSafe(record: LlmInvocationAuditRecord): Promise<void> {
    try {
      await this.persistAuditRecord(record);
    } catch (err) {
      logger.warn(
        {
          err,
          workspaceId: record.workspaceId,
          agentType: record.agentType,
          provider: record.provider,
        },
        'Failed to persist AI generation audit record',
      );
    }
  }

  /**
   * Executes a provider-agnostic LLM generation and automatically tracks tokens, cost, and audit log.
   */
  public async generateTracked(
    request: LlmGenerateRequest,
    context: LlmInvocationContext,
  ): Promise<LlmGenerateResponse> {
    return this.router.generate(request, context, async (record) => {
      await this.persistAuditSafe(record);
    });
  }

  public getProviderCatalog(): {
    providers: LlmProviderStatusSnapshot[];
    defaultModels: typeof DEFAULT_LLM_MODELS;
    pricing: typeof LLM_MODEL_PRICING;
  } {
    return {
      providers: this.router.listProviderStatus(),
      defaultModels: DEFAULT_LLM_MODELS,
      pricing: LLM_MODEL_PRICING,
    };
  }

  public async getUsageSummary(
    workspaceId: string,
    query: Partial<AiUsageSummaryQueryInput> = {},
  ): Promise<WorkspaceAiUsageSummary> {
    return this.auditRepo.summarizeUsageInWorkspace(workspaceId, query);
  }

  public async listAudits(
    workspaceId: string,
    query: Partial<ListAiAuditsQueryInput> = {},
  ): Promise<{
    audits: SerializedAiAudit[];
    pagination: { total: number; page: number; limit: number; totalPages: number };
  }> {
    const page = await this.auditRepo.listByWorkspace(workspaceId, query);
    return {
      audits: page.data.map(serializeAudit),
      pagination: {
        total: page.total,
        page: page.page,
        limit: page.limit,
        totalPages: page.totalPages,
      },
    };
  }

  public async getAudit(workspaceId: string, auditId: string): Promise<SerializedAiAudit> {
    const doc = await this.auditRepo.findByIdInWorkspace(workspaceId, auditId);
    if (!doc) {
      throw new NotFoundError('AI generation audit record not found in workspace');
    }
    return serializeAudit(doc);
  }
}

export const llmCostTrackingService = new LlmCostTrackingService();
