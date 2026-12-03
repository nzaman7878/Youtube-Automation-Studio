import {
  AuditAction,
  AuditTarget,
  type AgentType,
  type ExecuteAgentRunInput,
  type ListAgentRunsQueryInput,
} from '@yt-studio/shared';
import {
  AgentRegistry,
  WorkspaceScopedCheckpointer,
  defaultAgentCheckpointer,
  defaultAgentRegistry,
  type AgentGraphDefinition,
  type PromptResolver,
} from '@yt-studio/agents';
import { NotFoundError } from '../errors/app-error.js';
import { type IAgentRunDocument } from '../models/agent-run.model.js';
import {
  agentRunRepository,
  type IAgentRunRepository,
} from '../repositories/agent-run.repository.js';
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
  private readonly checkpointer: WorkspaceScopedCheckpointer;
  private readonly audit: IAuditService;

  constructor(deps?: {
    registry?: AgentRegistry;
    costTracking?: LlmCostTrackingService;
    prompts?: PromptRegistryService;
    runRepo?: IAgentRunRepository;
    checkpointer?: WorkspaceScopedCheckpointer;
    audit?: IAuditService;
  }) {
    this.registry = deps?.registry ?? defaultAgentRegistry;
    this.costTracking = deps?.costTracking ?? llmCostTrackingService;
    this.prompts = deps?.prompts ?? promptRegistryService;
    this.runRepo = deps?.runRepo ?? agentRunRepository;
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
        input: input.input ?? {},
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
