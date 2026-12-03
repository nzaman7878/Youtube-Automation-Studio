import { z } from 'zod';
import { LlmProviderEnum, type LlmProvider } from '../config/env.schema.js';
import { VideoPipelineStatusSchema } from './video.schema.js';

export enum AgentType {
  RESEARCH = 'RESEARCH',
  IDEA = 'IDEA',
  SCRIPT = 'SCRIPT',
  SEO = 'SEO',
  THUMBNAIL_BRIEF = 'THUMBNAIL_BRIEF',
  MODERATION = 'MODERATION',
  ANALYTICS = 'ANALYTICS',
}

export const AgentTypeSchema = z.nativeEnum(AgentType);

export const TokenUsageSchema = z.object({
  promptTokens: z.number().int().nonnegative(),
  completionTokens: z.number().int().nonnegative(),
  totalTokens: z.number().int().nonnegative(),
});

export const CostMetricsSchema = z.object({
  costUsd: z.number().nonnegative(),
  latencyMs: z.number().nonnegative(),
});

export const AIGenerationAuditSchema = z.object({
  id: z.string().uuid(),
  workspaceId: z.string().uuid(),
  channelId: z.string().uuid(),
  videoId: z.string().uuid().optional(),
  agentType: AgentTypeSchema,
  stage: VideoPipelineStatusSchema.optional(),
  provider: z.string(),
  model: z.string(),
  promptSnapshot: z.string(),
  completionOutput: z.string(),
  structuredOutput: z.record(z.unknown()).optional(),
  tokenUsage: TokenUsageSchema,
  costMetrics: CostMetricsSchema,
  createdAt: z.date(),
});

export const ThumbnailBriefSchema = z.object({
  concept: z.string().min(1),
  focalPoints: z.array(z.string()).min(1),
  compositionLayout: z.string(),
  colorPalette: z.array(z.string()).min(2),
  typographyBrief: z.object({
    headline: z.string().max(30),
    fontStyle: z.string(),
    placement: z.string(),
  }),
  visualCues: z.array(z.string()).default([]),
  emotionalHook: z.string(),
});

export type AgentTypeEnum = z.infer<typeof AgentTypeSchema>;
export type TokenUsage = z.infer<typeof TokenUsageSchema>;
export type CostMetrics = z.infer<typeof CostMetricsSchema>;
export type AIGenerationAudit = z.infer<typeof AIGenerationAuditSchema>;
export type ThumbnailBrief = z.infer<typeof ThumbnailBriefSchema>;

export const DEFAULT_LLM_MODELS: Readonly<Record<LlmProvider, string>> = {
  gemini: 'gemini-2.0-flash',
  openai: 'gpt-4o',
  anthropic: 'claude-3-7-sonnet-latest',
};

export interface LlmModelPricing {
  provider: LlmProvider;
  model: string;
  inputUsdPer1M: number;
  outputUsdPer1M: number;
  contextWindowTokens: number;
  maxOutputTokens: number;
  supportsJsonMode: boolean;
}

export const LLM_MODEL_PRICING: readonly LlmModelPricing[] = [
  {
    provider: 'gemini',
    model: 'gemini-2.0-flash',
    inputUsdPer1M: 0.1,
    outputUsdPer1M: 0.4,
    contextWindowTokens: 1_000_000,
    maxOutputTokens: 8_192,
    supportsJsonMode: true,
  },
  {
    provider: 'gemini',
    model: 'gemini-2.5-flash',
    inputUsdPer1M: 0.15,
    outputUsdPer1M: 0.6,
    contextWindowTokens: 1_000_000,
    maxOutputTokens: 65_536,
    supportsJsonMode: true,
  },
  {
    provider: 'gemini',
    model: 'gemini-2.5-pro',
    inputUsdPer1M: 1.25,
    outputUsdPer1M: 10.0,
    contextWindowTokens: 2_000_000,
    maxOutputTokens: 65_536,
    supportsJsonMode: true,
  },
  {
    provider: 'openai',
    model: 'gpt-4o',
    inputUsdPer1M: 2.5,
    outputUsdPer1M: 10.0,
    contextWindowTokens: 128_000,
    maxOutputTokens: 16_384,
    supportsJsonMode: true,
  },
  {
    provider: 'openai',
    model: 'gpt-4o-mini',
    inputUsdPer1M: 0.15,
    outputUsdPer1M: 0.6,
    contextWindowTokens: 128_000,
    maxOutputTokens: 16_384,
    supportsJsonMode: true,
  },
  {
    provider: 'anthropic',
    model: 'claude-3-7-sonnet-latest',
    inputUsdPer1M: 3.0,
    outputUsdPer1M: 15.0,
    contextWindowTokens: 200_000,
    maxOutputTokens: 8_192,
    supportsJsonMode: false,
  },
  {
    provider: 'anthropic',
    model: 'claude-3-5-haiku-latest',
    inputUsdPer1M: 0.8,
    outputUsdPer1M: 4.0,
    contextWindowTokens: 200_000,
    maxOutputTokens: 8_192,
    supportsJsonMode: false,
  },
];

export function resolveModelPricing(
  provider: LlmProvider,
  model: string,
): LlmModelPricing {
  const exact = LLM_MODEL_PRICING.find(
    (entry) => entry.provider === provider && entry.model === model,
  );
  if (exact) return exact;

  const prefixMatch = LLM_MODEL_PRICING.find(
    (entry) => entry.provider === provider && model.startsWith(entry.model),
  );
  if (prefixMatch) return prefixMatch;

  return (
    LLM_MODEL_PRICING.find(
      (entry) => entry.provider === provider && entry.model === DEFAULT_LLM_MODELS[provider],
    ) ?? LLM_MODEL_PRICING[0]!
  );
}

/**
 * Computes exact USD monetary cost for token usage rounded to 8 decimal places.
 */
export function calculateLlmCostUsd(
  provider: LlmProvider,
  model: string,
  usage: Pick<TokenUsage, 'promptTokens' | 'completionTokens'>,
): number {
  const pricing = resolveModelPricing(provider, model);
  const inputCost = (Math.max(0, usage.promptTokens) / 1_000_000) * pricing.inputUsdPer1M;
  const outputCost = (Math.max(0, usage.completionTokens) / 1_000_000) * pricing.outputUsdPer1M;
  return Math.round((inputCost + outputCost) * 100_000_000) / 100_000_000;
}

export const AiAuditStatusEnum = z.enum(['SUCCEEDED', 'FAILED']);
export type AiAuditStatus = z.infer<typeof AiAuditStatusEnum>;

export const ListAiAuditsQuerySchema = z.object({
  agentType: AgentTypeSchema.optional(),
  provider: LlmProviderEnum.optional(),
  channelId: z.string().trim().min(1).optional(),
  videoId: z.string().trim().min(1).optional(),
  status: AiAuditStatusEnum.optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const AiUsageSummaryQuerySchema = z.object({
  channelId: z.string().trim().min(1).optional(),
  agentType: AgentTypeSchema.optional(),
  provider: LlmProviderEnum.optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

export type ListAiAuditsQueryInput = z.infer<typeof ListAiAuditsQuerySchema>;
export type AiUsageSummaryQueryInput = z.infer<typeof AiUsageSummaryQuerySchema>;

export interface AiUsageBucketSummary {
  calls: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  costUsd: number;
}

export interface WorkspaceAiUsageSummary {
  workspaceId: string;
  generatedAt: string;
  totalCalls: number;
  succeededCalls: number;
  failedCalls: number;
  totalPromptTokens: number;
  totalCompletionTokens: number;
  totalTokens: number;
  totalCostUsd: number;
  avgLatencyMs: number;
  byProvider: Record<LlmProvider, AiUsageBucketSummary>;
  byAgentType: Partial<Record<AgentType, AiUsageBucketSummary>>;
}

export const AgentRunStatusEnum = z.enum([
  'PENDING',
  'RUNNING',
  'AWAITING_APPROVAL',
  'COMPLETED',
  'FAILED',
  'CANCELLED',
]);
export type AgentRunStatus = z.infer<typeof AgentRunStatusEnum>;

export const AgentStepTraceSchema = z.object({
  node: z.string().trim().min(1),
  status: z.enum(['STARTED', 'COMPLETED', 'FAILED']),
  startedAt: z.date(),
  finishedAt: z.date().optional(),
  durationMs: z.number().nonnegative().optional(),
  outputSummary: z.string().max(500).optional(),
  error: z.string().max(500).optional(),
});
export type AgentStepTrace = z.infer<typeof AgentStepTraceSchema>;

export const ExecuteAgentRunRequestSchema = z.object({
  workspaceId: z.string().trim().min(1).optional(),
  channelId: z.string().trim().min(1).optional(),
  videoId: z.string().trim().min(1).optional(),
  agentType: AgentTypeSchema,
  stage: VideoPipelineStatusSchema.optional(),
  input: z.record(z.unknown()).default({}),
  threadId: z.string().trim().min(1).max(120).optional(),
  preferredProvider: LlmProviderEnum.optional(),
  promptVersion: z.coerce.number().int().positive().optional(),
});
export type ExecuteAgentRunInput = z.infer<typeof ExecuteAgentRunRequestSchema>;

export const ListAgentRunsQuerySchema = z.object({
  agentType: AgentTypeSchema.optional(),
  status: AgentRunStatusEnum.optional(),
  channelId: z.string().trim().min(1).optional(),
  videoId: z.string().trim().min(1).optional(),
  threadId: z.string().trim().min(1).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type ListAgentRunsQueryInput = z.infer<typeof ListAgentRunsQuerySchema>;
