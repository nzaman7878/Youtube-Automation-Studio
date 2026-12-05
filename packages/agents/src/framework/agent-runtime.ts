import crypto from 'node:crypto';
import { END, START, StateGraph } from '@langchain/langgraph';
import {
  AgentType,
  VideoPipelineStatus,
  type AgentRunStatus,
  type AgentStepTrace,
  type GuardrailEvaluationResult,
  type LlmProvider,
  type PromptVariableValues,
  type TokenUsage,
} from '@yt-studio/shared';
import { type ZodTypeAny } from 'zod';
import {
  type LlmGenerateRequest,
  type LlmGenerateResponse,
  type LlmInvocationContext,
} from '../types.js';
import {
  InMemoryPromptRegistry,
  defaultPromptRegistry,
  type RenderedPromptPayload,
} from '../prompts/prompt-registry.js';
import { tryParseStructuredJson } from '../providers/http-helpers.js';
import {
  evaluateInputGuardrails,
  evaluateOutputGuardrails,
  mergeGuardrailEvaluations,
} from '../guardrails/safety-guardrails.js';
import {
  BaseAgentGraphStateAnnotation,
  type BaseAgentGraphState,
  type BaseAgentGraphUpdate,
} from './agent-state.js';
import {
  WorkspaceScopedCheckpointer,
  buildScopedThreadId,
  defaultAgentCheckpointer,
} from './checkpointer.js';

export interface PromptResolver {
  render(params: {
    workspaceId: string;
    key: string;
    variables: PromptVariableValues;
    version?: number;
  }): Promise<RenderedPromptPayload> | RenderedPromptPayload;
}

export class DefaultRegistryPromptResolver implements PromptResolver {
  private readonly registry: InMemoryPromptRegistry;

  constructor(registry: InMemoryPromptRegistry = defaultPromptRegistry) {
    this.registry = registry;
  }

  public render(params: {
    workspaceId: string;
    key: string;
    variables: PromptVariableValues;
    version?: number;
  }): RenderedPromptPayload {
    return this.registry.render(params.key, params.variables, params.version);
  }
}

export interface AgentGraphDefinition {
  agentType: AgentType;
  name: string;
  description: string;
  promptKey: string;
  defaultStage?: VideoPipelineStatus;
  outputSchema?: ZodTypeAny;
  maxRepairRetries?: number;
  mapInputToPromptVariables?: (
    input: Record<string, unknown>,
    state: BaseAgentGraphState,
  ) => PromptVariableValues;
  normalizeOutput?: (
    parsed: Record<string, unknown> | undefined,
    raw: string,
    state: BaseAgentGraphState,
  ) => Record<string, unknown>;
}

export interface LlmRunnerLike {
  generate(
    request: LlmGenerateRequest,
    context: LlmInvocationContext,
  ): Promise<LlmGenerateResponse>;
}

export interface AgentRuntimeDependencies {
  llmRouter: LlmRunnerLike;
  promptResolver?: PromptResolver;
  checkpointer?: WorkspaceScopedCheckpointer;
  nowProvider?: () => Date;
}

export interface ExecuteAgentWorkflowInput {
  runId?: string;
  workspaceId: string;
  channelId?: string;
  videoId?: string;
  threadId?: string;
  stage?: VideoPipelineStatus;
  preferredProvider?: LlmProvider;
  promptVersion?: number;
  requireApproval?: boolean;
  input: Record<string, unknown>;
}

export interface AgentWorkflowExecutionResult {
  runId: string;
  threadId: string;
  checkpointThreadKey: string;
  agentType: AgentType;
  status: AgentRunStatus;
  output?: Record<string, unknown>;
  rawOutput: string;
  stepTraces: AgentStepTrace[];
  tokenUsage: TokenUsage;
  costUsd: number;
  durationMs: number;
  guardrails?: GuardrailEvaluationResult;
  errorMessage?: string;
}

function extractForbiddenPhrasesFromInput(input: Record<string, unknown>): string[] {
  const raw = input['brandForbiddenPhrases'] ?? input['forbiddenPhrases'];
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw
    .filter((entry): entry is string => typeof entry === 'string')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function formatBlockingGuardrailMessage(
  prefix: string,
  result: GuardrailEvaluationResult,
): string {
  const blocking = result.violations.filter((v) => v.severity === 'BLOCK');
  const rules = blocking.map((v) => v.ruleId).join(', ') || 'safety_policy';
  const detail = blocking[0]?.message ?? 'Policy guardrail violation detected.';
  return `${prefix} (${rules}): ${detail}`;
}

function coercePromptVariables(input: Record<string, unknown>): PromptVariableValues {
  const vars: PromptVariableValues = {};
  for (const [k, v] of Object.entries(input)) {
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
      vars[k] = v;
    } else if (v !== undefined && v !== null) {
      vars[k] = JSON.stringify(v);
    }
  }
  return vars;
}

/**
 * Compiles a stateful LangGraph StateGraph for an AgentGraphDefinition with prompt resolution,
 * tracked LLM invocation, schema validation, and conditional repair loop.
 */
export function compileAgentStateGraph(
  definition: AgentGraphDefinition,
  deps: AgentRuntimeDependencies,
) {
  const promptResolver = deps.promptResolver ?? new DefaultRegistryPromptResolver();
  const nowProvider = deps.nowProvider ?? (() => new Date());
  const checkpointer = deps.checkpointer ?? defaultAgentCheckpointer;
  const maxRepairRetries = Math.max(0, definition.maxRepairRetries ?? 1);

  const preparePromptNode = async (
    state: BaseAgentGraphState,
  ): Promise<BaseAgentGraphUpdate> => {
    const startedAt = nowProvider();
    try {
      const inputGuard = evaluateInputGuardrails({
        input: state.input,
        agentType: definition.agentType,
        stage: 'INPUT',
      });

      if (inputGuard.blocked) {
        const finishedAt = nowProvider();
        const reason = formatBlockingGuardrailMessage('Input blocked by safety guardrails', inputGuard);
        return {
          guardrails: inputGuard,
          errorMessage: reason,
          stepTraces: [
            {
              node: 'guardrail_input',
              status: 'FAILED',
              startedAt,
              finishedAt,
              durationMs: Math.max(0, finishedAt.getTime() - startedAt.getTime()),
              error: reason.slice(0, 500),
            },
          ],
        };
      }

      const vars = definition.mapInputToPromptVariables
        ? definition.mapInputToPromptVariables(state.input, state)
        : coercePromptVariables(state.input);

      const rendered = await promptResolver.render({
        workspaceId: state.workspaceId,
        key: definition.promptKey,
        variables: vars,
        version: state.promptVersion,
      });

      const revisionInstructions =
        typeof state.input['revisionInstructions'] === 'string'
          ? state.input['revisionInstructions'].trim()
          : '';
      const finalRendered = revisionInstructions
        ? {
            ...rendered,
            userPrompt: `${rendered.userPrompt}\n\nHuman Reviewer Revision Instructions: ${revisionInstructions}`,
          }
        : rendered;

      const finishedAt = nowProvider();
      return {
        guardrails: inputGuard,
        renderedPrompt: finalRendered,
        stepTraces: [
          {
            node: 'prepare_prompt',
            status: 'COMPLETED',
            startedAt,
            finishedAt,
            durationMs: Math.max(0, finishedAt.getTime() - startedAt.getTime()),
            outputSummary: `Rendered '${rendered.key}' v${rendered.version} (${rendered.source})`,
          },
        ],
      };
    } catch (err) {
      const finishedAt = nowProvider();
      const message = err instanceof Error ? err.message : String(err);
      return {
        errorMessage: message,
        stepTraces: [
          {
            node: 'prepare_prompt',
            status: 'FAILED',
            startedAt,
            finishedAt,
            durationMs: Math.max(0, finishedAt.getTime() - startedAt.getTime()),
            error: message,
          },
        ],
      };
    }
  };

  const invokeLlmNode = async (
    state: BaseAgentGraphState,
  ): Promise<BaseAgentGraphUpdate> => {
    if (state.errorMessage || !state.renderedPrompt) {
      return {};
    }

    const startedAt = nowProvider();
    try {
      const prompt = state.renderedPrompt;
      const messages =
        state.retryCount > 0 && state.validationError
          ? [
              { role: 'user' as const, content: prompt.userPrompt },
              { role: 'assistant' as const, content: state.rawOutput },
              {
                role: 'user' as const,
                content: `Your previous output failed schema validation: ${state.validationError}. Fix the response and return valid output only.`,
              },
            ]
          : [{ role: 'user' as const, content: prompt.userPrompt }];

      const response = await deps.llmRouter.generate(
        {
          systemPrompt: prompt.systemPrompt,
          messages,
          model: prompt.preferredModel,
          temperature: prompt.temperature,
          maxTokens: prompt.maxTokens,
          responseFormat: prompt.responseFormat,
        },
        {
          workspaceId: state.workspaceId,
          channelId: state.channelId,
          videoId: state.videoId,
          agentType: state.agentType,
          stage: state.stage ?? definition.defaultStage,
          preferredProvider: state.preferredProvider ?? prompt.preferredProvider,
        },
      );

      const finishedAt = nowProvider();
      return {
        rawOutput: response.content,
        structuredOutput:
          response.structured ?? tryParseStructuredJson(response.content),
        tokenUsage: response.tokenUsage,
        costUsd: response.costUsd,
        stepTraces: [
          {
            node: 'invoke_llm',
            status: 'COMPLETED',
            startedAt,
            finishedAt,
            durationMs: Math.max(0, finishedAt.getTime() - startedAt.getTime()),
            outputSummary: `LLM ${response.provider}:${response.model} (${response.tokenUsage.totalTokens} tokens, $${response.costUsd})`,
          },
        ],
      };
    } catch (err) {
      const finishedAt = nowProvider();
      const message = err instanceof Error ? err.message : String(err);
      return {
        errorMessage: message,
        stepTraces: [
          {
            node: 'invoke_llm',
            status: 'FAILED',
            startedAt,
            finishedAt,
            durationMs: Math.max(0, finishedAt.getTime() - startedAt.getTime()),
            error: message,
          },
        ],
      };
    }
  };

  const validateOutputNode = async (
    state: BaseAgentGraphState,
  ): Promise<BaseAgentGraphUpdate> => {
    if (state.errorMessage) {
      return {};
    }

    const startedAt = nowProvider();
    const candidate = state.structuredOutput ?? tryParseStructuredJson(state.rawOutput);
    const normalized = definition.normalizeOutput
      ? definition.normalizeOutput(candidate, state.rawOutput, state)
      : candidate;

    if (!definition.outputSchema) {
      const validatedPayload = normalized ?? { text: state.rawOutput };
      const outputGuard = evaluateOutputGuardrails({
        payload: validatedPayload,
        agentType: definition.agentType,
        forbiddenPhrases: extractForbiddenPhrasesFromInput(state.input),
        strictBrandSafety: state.input['strictBrandSafety'] === true,
        stage: 'OUTPUT',
      });
      const mergedGuard = mergeGuardrailEvaluations([state.guardrails, outputGuard]);
      const finishedAt = nowProvider();
      if (outputGuard.blocked) {
        const reason = formatBlockingGuardrailMessage(
          'Output blocked by safety guardrails',
          outputGuard,
        );
        return {
          validationError: undefined,
          errorMessage: reason,
          guardrails: mergedGuard,
          stepTraces: [
            {
              node: 'guardrail_output',
              status: 'FAILED',
              startedAt,
              finishedAt,
              durationMs: Math.max(0, finishedAt.getTime() - startedAt.getTime()),
              error: reason.slice(0, 500),
            },
          ],
        };
      }

      return {
        validationError: undefined,
        structuredOutput: validatedPayload,
        guardrails: mergedGuard,
        stepTraces: [
          {
            node: 'validate_output',
            status: 'COMPLETED',
            startedAt,
            finishedAt,
            durationMs: Math.max(0, finishedAt.getTime() - startedAt.getTime()),
            outputSummary: 'Validated untyped output payload',
          },
        ],
      };
    }

    if (!normalized) {
      const finishedAt = nowProvider();
      const errMsg = 'Expected valid JSON object matching output schema';
      return {
        validationError: errMsg,
        retryCount: state.retryCount + 1,
        stepTraces: [
          {
            node: 'validate_output',
            status: 'FAILED',
            startedAt,
            finishedAt,
            durationMs: Math.max(0, finishedAt.getTime() - startedAt.getTime()),
            error: errMsg,
          },
        ],
      };
    }

    const parsed = definition.outputSchema.safeParse(normalized);
    if (!parsed.success) {
      const finishedAt = nowProvider();
      const errMsg = parsed.error.errors.map((e) => `${e.path.join('.')}: ${e.message}`).join('; ');
      return {
        validationError: errMsg,
        retryCount: state.retryCount + 1,
        stepTraces: [
          {
            node: 'validate_output',
            status: 'FAILED',
            startedAt,
            finishedAt,
            durationMs: Math.max(0, finishedAt.getTime() - startedAt.getTime()),
            error: errMsg,
          },
        ],
      };
    }

    const validatedPayload = parsed.data as Record<string, unknown>;
    const outputGuard = evaluateOutputGuardrails({
      payload: validatedPayload,
      agentType: definition.agentType,
      forbiddenPhrases: extractForbiddenPhrasesFromInput(state.input),
      strictBrandSafety: state.input['strictBrandSafety'] === true,
      stage: 'OUTPUT',
    });
    const mergedGuard = mergeGuardrailEvaluations([state.guardrails, outputGuard]);
    const finishedAt = nowProvider();

    if (outputGuard.blocked) {
      const reason = formatBlockingGuardrailMessage(
        'Output blocked by safety guardrails',
        outputGuard,
      );
      return {
        validationError: undefined,
        errorMessage: reason,
        guardrails: mergedGuard,
        stepTraces: [
          {
            node: 'guardrail_output',
            status: 'FAILED',
            startedAt,
            finishedAt,
            durationMs: Math.max(0, finishedAt.getTime() - startedAt.getTime()),
            error: reason.slice(0, 500),
          },
        ],
      };
    }

    return {
      validationError: undefined,
      structuredOutput: validatedPayload,
      guardrails: mergedGuard,
      stepTraces: [
        {
          node: 'validate_output',
          status: 'COMPLETED',
          startedAt,
          finishedAt,
          durationMs: Math.max(0, finishedAt.getTime() - startedAt.getTime()),
          outputSummary:
            outputGuard.violations.length > 0
              ? `Output schema passed (${outputGuard.violations.length} guardrail warning(s))`
              : 'Output schema validation passed',
        },
      ],
    };
  };

  const approvalGateNode = async (
    _state: BaseAgentGraphState,
  ): Promise<BaseAgentGraphUpdate> => {
    const startedAt = nowProvider();
    const finishedAt = nowProvider();
    return {
      awaitingApproval: true,
      approved: undefined,
      stepTraces: [
        {
          node: 'approval_gate',
          status: 'COMPLETED',
          startedAt,
          finishedAt,
          durationMs: Math.max(0, finishedAt.getTime() - startedAt.getTime()),
          outputSummary: 'Paused at human-in-the-loop approval gate',
        },
      ],
    };
  };

  const graph = new StateGraph(BaseAgentGraphStateAnnotation)
    .addNode('prepare_prompt', preparePromptNode)
    .addNode('invoke_llm', invokeLlmNode)
    .addNode('validate_output', validateOutputNode)
    .addNode('approval_gate', approvalGateNode)
    .addEdge(START, 'prepare_prompt')
    .addConditionalEdges('prepare_prompt', (state) =>
      state.errorMessage ? END : 'invoke_llm',
    )
    .addConditionalEdges('invoke_llm', (state) =>
      state.errorMessage ? END : 'validate_output',
    )
    .addConditionalEdges('validate_output', (state) => {
      if (state.errorMessage) {
        return END;
      }
      if (state.validationError) {
        return state.retryCount <= maxRepairRetries ? 'invoke_llm' : END;
      }
      return state.requireApproval ? 'approval_gate' : END;
    })
    .addEdge('approval_gate', END);

  return graph.compile({ checkpointer: checkpointer.saver });
}

/**
 * Validates human-edited approval output overrides against an agent definition's Zod schema.
 */
export function validateAgentEditedOutput(
  definition: AgentGraphDefinition,
  editedOutput: Record<string, unknown>,
): { valid: true; data: Record<string, unknown> } | { valid: false; error: string } {
  if (!definition.outputSchema) {
    return { valid: true, data: editedOutput };
  }
  const parsed = definition.outputSchema.safeParse(editedOutput);
  if (!parsed.success) {
    return {
      valid: false,
      error: parsed.error.errors
        .map((e) => `${e.path.join('.') || 'output'}: ${e.message}`)
        .join('; '),
    };
  }
  return { valid: true, data: parsed.data as Record<string, unknown> };
}

/**
 * Executes an agent graph end-to-end with LangGraph thread checkpointing and telemetry aggregation.
 */
export async function executeAgentWorkflow(
  definition: AgentGraphDefinition,
  input: ExecuteAgentWorkflowInput,
  deps: AgentRuntimeDependencies,
): Promise<AgentWorkflowExecutionResult> {
  const nowProvider = deps.nowProvider ?? (() => new Date());
  const checkpointer = deps.checkpointer ?? defaultAgentCheckpointer;
  const runId = input.runId ?? crypto.randomUUID();
  const threadId = input.threadId ?? runId;
  const startedMs = nowProvider().getTime();

  const compiled = compileAgentStateGraph(definition, deps);
  const finalState = await compiled.invoke(
    {
      runId,
      workspaceId: input.workspaceId,
      channelId: input.channelId,
      videoId: input.videoId,
      threadId,
      agentType: definition.agentType,
      stage: input.stage ?? definition.defaultStage,
      preferredProvider: input.preferredProvider,
      promptVersion: input.promptVersion,
      requireApproval: Boolean(input.requireApproval),
      input: input.input,
      retryCount: 0,
    },
    checkpointer.getThreadConfig(input.workspaceId, threadId),
  );

  const durationMs = Math.max(0, nowProvider().getTime() - startedMs);
  const terminalError = finalState.errorMessage ?? finalState.validationError;

  return {
    runId,
    threadId,
    checkpointThreadKey: buildScopedThreadId(input.workspaceId, threadId),
    agentType: definition.agentType,
    status: terminalError
      ? 'FAILED'
      : finalState.awaitingApproval
        ? 'AWAITING_APPROVAL'
        : 'COMPLETED',
    output: terminalError ? undefined : finalState.structuredOutput,
    rawOutput: finalState.rawOutput ?? '',
    stepTraces: finalState.stepTraces ?? [],
    tokenUsage: finalState.tokenUsage ?? {
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
    },
    costUsd: finalState.costUsd ?? 0,
    durationMs,
    ...(finalState.guardrails ? { guardrails: finalState.guardrails } : {}),
    ...(terminalError ? { errorMessage: terminalError } : {}),
  };
}
