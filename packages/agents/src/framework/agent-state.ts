import { Annotation } from '@langchain/langgraph';
import {
  AgentType,
  VideoPipelineStatus,
  type AgentStepTrace,
  type GuardrailEvaluationResult,
  type LlmProvider,
  type TokenUsage,
} from '@yt-studio/shared';
import { type RenderedPromptPayload } from '../prompts/prompt-registry.js';

function roundUsd(value: number): number {
  return Math.round(value * 100_000_000) / 100_000_000;
}

/**
 * Shared LangGraph state definition inherited by YT Automation Studio agent workflows.
 */
export const BaseAgentGraphStateAnnotation = Annotation.Root({
  runId: Annotation<string>(),
  workspaceId: Annotation<string>(),
  channelId: Annotation<string | undefined>({
    reducer: (_prev, next) => next,
    default: () => undefined,
  }),
  videoId: Annotation<string | undefined>({
    reducer: (_prev, next) => next,
    default: () => undefined,
  }),
  threadId: Annotation<string>(),
  agentType: Annotation<AgentType>(),
  stage: Annotation<VideoPipelineStatus | undefined>({
    reducer: (_prev, next) => next,
    default: () => undefined,
  }),
  preferredProvider: Annotation<LlmProvider | undefined>({
    reducer: (_prev, next) => next,
    default: () => undefined,
  }),
  promptVersion: Annotation<number | undefined>({
    reducer: (_prev, next) => next,
    default: () => undefined,
  }),
  input: Annotation<Record<string, unknown>>({
    reducer: (_prev, next) => next,
    default: () => ({}),
  }),
  renderedPrompt: Annotation<RenderedPromptPayload | undefined>({
    reducer: (_prev, next) => next,
    default: () => undefined,
  }),
  rawOutput: Annotation<string>({
    reducer: (_prev, next) => next,
    default: () => '',
  }),
  structuredOutput: Annotation<Record<string, unknown> | undefined>({
    reducer: (_prev, next) => next,
    default: () => undefined,
  }),
  validationError: Annotation<string | undefined>({
    reducer: (_prev, next) => next,
    default: () => undefined,
  }),
  retryCount: Annotation<number>({
    reducer: (_prev, next) => next,
    default: () => 0,
  }),
  stepTraces: Annotation<AgentStepTrace[]>({
    reducer: (prev, next) => [...prev, ...next],
    default: () => [],
  }),
  tokenUsage: Annotation<TokenUsage>({
    reducer: (prev, next) => ({
      promptTokens: prev.promptTokens + next.promptTokens,
      completionTokens: prev.completionTokens + next.completionTokens,
      totalTokens: prev.totalTokens + next.totalTokens,
    }),
    default: () => ({
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
    }),
  }),
  costUsd: Annotation<number>({
    reducer: (prev, next) => roundUsd(prev + next),
    default: () => 0,
  }),
  awaitingApproval: Annotation<boolean>({
    reducer: (_prev, next) => next,
    default: () => false,
  }),
  requireApproval: Annotation<boolean>({
    reducer: (_prev, next) => next,
    default: () => false,
  }),
  approved: Annotation<boolean | undefined>({
    reducer: (_prev, next) => next,
    default: () => undefined,
  }),
  guardrails: Annotation<GuardrailEvaluationResult | undefined>({
    reducer: (_prev, next) => next,
    default: () => undefined,
  }),
  errorMessage: Annotation<string | undefined>({
    reducer: (_prev, next) => next,
    default: () => undefined,
  }),
});

export type BaseAgentGraphState = typeof BaseAgentGraphStateAnnotation.State;
export type BaseAgentGraphUpdate = typeof BaseAgentGraphStateAnnotation.Update;
