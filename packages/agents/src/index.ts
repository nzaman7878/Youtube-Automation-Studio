import { VideoPipelineStatus } from '@yt-studio/shared';

export interface AgentRunMetadata {
  runId: string;
  agentName: string;
  prompt: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  costUsd: number;
  durationMs: number;
  createdAt: Date;
}

export interface AgentContext {
  workspaceId: string;
  channelId: string;
  stage: VideoPipelineStatus;
}

export * from './types.js';
export * from './providers/gemini.provider.js';
export * from './providers/openai.provider.js';
export * from './providers/anthropic.provider.js';
export * from './providers/mock.provider.js';
export * from './providers/http-helpers.js';
export * from './llm-router.service.js';
export * from './prompts/default-prompts.js';
export * from './prompts/prompt-registry.js';
export * from './framework/agent-state.js';
export * from './framework/checkpointer.js';
export * from './framework/agent-runtime.js';
export * from './framework/agent-registry.js';
export * from './agents/research.agent.js';
export * from './agents/idea.agent.js';
export * from './agents/script.agent.js';
export * from './agents/seo.agent.js';
export * from './agents/thumbnail-brief.agent.js';
export * from './agents/content-calendar.agent.js';
export * from './agents/moderation.agent.js';
export * from './agents/reply-draft.agent.js';
export * from './agents/analytics.agent.js';
export * from './memory/memory-context.js';
export * from './guardrails/safety-guardrails.js';
export * from './evals/golden-datasets.js';
export * from './evals/agent-eval-harness.js';
