import {
  AgentType,
  AuditAction,
  AuditTarget,
  VideoPipelineStatus,
  type ExecuteAgentRunInput,
  type IdeaAgentRequestInput,
  type ListAgentRunsQueryInput,
  type ResearchAgentRequestInput,
} from '@yt-studio/shared';
import {
  AgentRegistry,
  WorkspaceScopedCheckpointer,
  defaultAgentCheckpointer,
  defaultAgentRegistry,
  type AgentGraphDefinition,
  type PromptResolver,
} from '@yt-studio/agents';
import { config } from '../config.js';
import { NotFoundError } from '../errors/app-error.js';
import { type IAgentRunDocument } from '../models/agent-run.model.js';
import {
  agentRunRepository,
  type IAgentRunRepository,
} from '../repositories/agent-run.repository.js';
import {
  channelRepository,
  type IChannelRepository,
} from '../repositories/channel.repository.js';
import {
  videoRepository,
  type IVideoRepository,
} from '../repositories/video.repository.js';
import { auditService, type IAuditService } from './audit.service.js';
import {
  llmCostTrackingService,
  type LlmCostTrackingService,
} from './llm-cost-tracking.service.js';
import {
  promptRegistryService,
  type PromptRegistryService,
} from './prompt-registry.service.js';
import { type WorkspaceAuditContext } from './workspace.service.js';

export type SerializedAgentRun = Record<string, unknown>;

function serializeRun(doc: IAgentRunDocument): SerializedAgentRun {
  return (typeof doc.toJSON === 'function' ? doc.toJSON() : doc) as SerializedAgentRun;
}

export class AgentOrchestratorService {
  private readonly registry: AgentRegistry;
  private readonly costTracking: LlmCostTrackingService;
  private readonly prompts: PromptRegistryService;
  private readonly runRepo: IAgentRunRepository;
  private readonly channels?: IChannelRepository;
  private readonly videos?: IVideoRepository;
  private readonly checkpointer: WorkspaceScopedCheckpointer;
  private readonly audit: IAuditService;

  constructor(deps?: {
    registry?: AgentRegistry;
    costTracking?: LlmCostTrackingService;
    prompts?: PromptRegistryService;
    runRepo?: IAgentRunRepository;
    channelRepo?: IChannelRepository;
    videoRepo?: IVideoRepository;
    checkpointer?: WorkspaceScopedCheckpointer;
    audit?: IAuditService;
  }) {
    this.registry = deps?.registry ?? defaultAgentRegistry;
    this.costTracking = deps?.costTracking ?? llmCostTrackingService;
    this.prompts = deps?.prompts ?? promptRegistryService;
    this.runRepo = deps?.runRepo ?? agentRunRepository;
    this.channels =
      deps?.channelRepo ?? (config.NODE_ENV === 'test' ? undefined : channelRepository);
    this.videos =
      deps?.videoRepo ?? (config.NODE_ENV === 'test' ? undefined : videoRepository);
    this.checkpointer = deps?.checkpointer ?? defaultAgentCheckpointer;
    this.audit = deps?.audit ?? auditService;
  }

  public listAgents(): Array<
    Pick<AgentGraphDefinition, 'agentType' | 'name' | 'description' | 'promptKey' | 'defaultStage'>
  > {
    return this.registry.listDefinitions().map((def) => ({
      agentType: def.agentType,
      name: def.name,
      description: def.description,
      promptKey: def.promptKey,
      defaultStage: def.defaultStage,
    }));
  }

  private async enrichExecutionInput(
    workspaceId: string,
    agentType: AgentType,
    channelId: string | undefined,
    rawInput: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    if (
      (agentType !== AgentType.RESEARCH && agentType !== AgentType.IDEA) ||
      !channelId
    ) {
      return rawInput;
    }

    const enriched: Record<string, unknown> = { ...rawInput };
    if (enriched['channelName'] === undefined && this.channels) {
      const channel = await this.channels.findByIdInWorkspace(workspaceId, channelId);
      if (channel?.metadata?.title) {
        enriched['channelName'] = channel.metadata.title;
      }
    }

    if (enriched['recentVideoTitles'] === undefined && this.videos) {
      const page = await this.videos.listByWorkspace(workspaceId, {
        channelId,
        page: 1,
        limit: 10,
      });
      const titles = page.data
        .map((v) => v.metadata?.title)
        .filter((t): t is string => typeof t === 'string' && t.trim().length > 0);
      if (titles.length > 0) {
        enriched['recentVideoTitles'] = titles;
      }
    }

    return enriched;
  }

  public async executeRun(
    workspaceId: string,
    input: ExecuteAgentRunInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<SerializedAgentRun> {
    const def = this.registry.get(input.agentType);
    if (!def) {
      throw new NotFoundError(`Agent workflow '${input.agentType}' is not registered`);
    }

    const promptResolver: PromptResolver = {
      render: ({ workspaceId: wsId, key, variables, version }) => {
        const cleanVars: Record<string, string | number | boolean> = {};
        for (const [k, v] of Object.entries(variables)) {
          if (v !== undefined) cleanVars[k] = v;
        }
        return this.prompts.renderPrompt(wsId, key, {
          variables: cleanVars,
          version,
        });
      },
    };

    const hydratedInput = await this.enrichExecutionInput(
      workspaceId,
      input.agentType,
      input.channelId,
      input.input ?? {},
    );

    const result = await this.registry.execute(
      input.agentType,
      {
        workspaceId,
        channelId: input.channelId,
        videoId: input.videoId,
        stage: input.stage,
        threadId: input.threadId,
        preferredProvider: input.preferredProvider,
        promptVersion: input.promptVersion,
        input: hydratedInput,
      },
      {
        llmRouter: {
          generate: (req, ctx) => this.costTracking.generateTracked(req, ctx),
        },
        promptResolver,
        checkpointer: this.checkpointer,
      },
    );

    const saved = await this.runRepo.createRun({
      workspaceId,
      channelId: input.channelId,
      videoId: input.videoId,
      agentType: input.agentType as AgentType,
      stage: input.stage ?? def.defaultStage,
      threadId: result.threadId,
      checkpointThreadKey: result.checkpointThreadKey,
      status: result.status,
      input: input.input ?? {},
      output: result.output,
      rawOutput: result.rawOutput,
      stepTraces: result.stepTraces,
      tokenUsage: result.tokenUsage,
      costUsd: result.costUsd,
      durationMs: result.durationMs,
      errorMessage: result.errorMessage,
      createdByUserId: auditContext?.actorUserId,
    });

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.CREATE,
      targetType: AuditTarget.WORKFLOW,
      targetId: String(saved._id),
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      newState: {
        agentType: saved.agentType,
        status: saved.status,
        threadId: saved.threadId,
        costUsd: saved.costUsd,
      },
      metadata: { event: 'AGENT_RUN_EXECUTED' },
    });

    return serializeRun(saved);
  }

  public async runResearch(
    workspaceId: string,
    input: ResearchAgentRequestInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<SerializedAgentRun> {
    return this.executeRun(
      workspaceId,
      {
        channelId: input.channelId,
        agentType: AgentType.RESEARCH,
        stage: VideoPipelineStatus.RESEARCH,
        threadId: input.threadId,
        preferredProvider: input.preferredProvider,
        promptVersion: input.promptVersion,
        input: {
          niche: input.niche,
          audience: input.audience,
          regionCode: input.regionCode,
          competitorHandles: input.competitorHandles,
          competitorSummary: input.competitorSummary,
          seedKeywords: input.seedKeywords,
        },
      },
      auditContext,
    );
  }

  public async runIdeas(
    workspaceId: string,
    input: IdeaAgentRequestInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<SerializedAgentRun> {
    let researchContext = input.researchContext;

    if (input.researchRunId) {
      const researchRun = await this.runRepo.findByIdInWorkspace(
        workspaceId,
        input.researchRunId,
      );
      if (!researchRun) {
        throw new NotFoundError('Referenced research run not found in workspace');
      }
      if (researchRun.output && typeof researchRun.output === 'object') {
        const out = researchRun.output as Record<string, unknown>;
        const summary =
          typeof out['executiveSummary'] === 'string' ? out['executiveSummary'] : '';
        const angles = Array.isArray(out['trendingAngles'])
          ? out['trendingAngles']
              .map((a) =>
                a && typeof a === 'object' ? (a as Record<string, unknown>)['title'] : undefined,
              )
              .filter((t): t is string => typeof t === 'string')
          : [];
        const derived = [summary, angles.length > 0 ? `Angles: ${angles.join(', ')}` : '']
          .filter(Boolean)
          .join(' | ');
        if (derived) {
          researchContext = researchContext
            ? `${researchContext} | ${derived}`
            : derived;
        }
      }
    }

    return this.executeRun(
      workspaceId,
      {
        channelId: input.channelId,
        agentType: AgentType.IDEA,
        stage: VideoPipelineStatus.IDEA,
        threadId: input.threadId,
        preferredProvider: input.preferredProvider,
        promptVersion: input.promptVersion,
        input: {
          topic: input.topic,
          brandVoice: input.brandVoice,
          targetAudience: input.targetAudience,
          preferredFormat: input.preferredFormat,
          count: input.count,
          researchContext,
        },
      },
      auditContext,
    );
  }

  public async listRuns(
    workspaceId: string,
    query: Partial<ListAgentRunsQueryInput> = {},
  ): Promise<{
    runs: SerializedAgentRun[];
    pagination: { total: number; page: number; limit: number; totalPages: number };
  }> {
    const page = await this.runRepo.listByWorkspace(workspaceId, query);
    return {
      runs: page.data.map(serializeRun),
      pagination: {
        total: page.total,
        page: page.page,
        limit: page.limit,
        totalPages: page.totalPages,
      },
    };
  }

  public async getRun(workspaceId: string, runId: string): Promise<SerializedAgentRun> {
    const doc = await this.runRepo.findByIdInWorkspace(workspaceId, runId);
    if (!doc) {
      throw new NotFoundError('Agent run not found in workspace');
    }
    return serializeRun(doc);
  }
}

export const agentOrchestratorService = new AgentOrchestratorService();
