import { z } from 'zod';
import { LlmProviderEnum, type LlmProvider } from '../config/env.schema.js';
import { MetricTrendSchema } from './analytics.schema.js';
import {
  CommentCategory,
  CommentCategorySchema,
  ModerationStatus,
  ModerationStatusSchema,
} from './comment.schema.js';
import { VideoPipelineStatus, VideoPipelineStatusSchema } from './video.schema.js';

export enum AgentType {
  RESEARCH = 'RESEARCH',
  IDEA = 'IDEA',
  SCRIPT = 'SCRIPT',
  SEO = 'SEO',
  THUMBNAIL_BRIEF = 'THUMBNAIL_BRIEF',
  CONTENT_CALENDAR = 'CONTENT_CALENDAR',
  MODERATION = 'MODERATION',
  REPLY_DRAFTING = 'REPLY_DRAFTING',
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

export const ThumbnailBriefVariantSchema = z.object({
  label: z.string().trim().min(1).max(40),
  headline: z.string().trim().min(1).max(30),
  visualTwist: z.string().trim().min(2).max(240),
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
  contrastScore: z.number().int().min(0).max(100).optional(),
  abVariantIdeas: z.array(ThumbnailBriefVariantSchema).max(3).default([]),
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
  requireApproval: z.boolean().optional(),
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

export const ResearchTrendAngleSchema = z.object({
  title: z.string().trim().min(2).max(160),
  angleType: z
    .enum(['TRENDING', 'COMPETITOR_GAP', 'EVERGREEN', 'CONTRARIAN'])
    .default('TRENDING'),
  momentumScore: z.number().min(0).max(100).default(75),
  difficulty: z.enum(['LOW', 'MEDIUM', 'HIGH']).default('MEDIUM'),
  hookThesis: z.string().trim().min(2).max(400),
  targetKeywords: z.array(z.string().trim().min(1)).default([]),
});

export const CompetitorGapSchema = z.object({
  topic: z.string().trim().min(2).max(160),
  underservedNeed: z.string().trim().min(2).max(400),
  differentiationAngle: z.string().trim().min(2).max(400),
  estimatedCtrPotential: z.enum(['LOW', 'MEDIUM', 'HIGH']).default('MEDIUM'),
});

export const ResearchKeywordSchema = z.object({
  keyword: z.string().trim().min(1).max(120),
  intent: z
    .enum(['DISCOVERY', 'COMPARISON', 'TUTORIAL', 'NEWS'])
    .default('DISCOVERY'),
  priority: z.enum(['HIGH', 'MEDIUM', 'LOW']).default('MEDIUM'),
});

export const ResearchAgentOutputSchema = z.object({
  niche: z.string().trim().min(1).max(200),
  executiveSummary: z.string().trim().min(5).max(1500),
  trendingAngles: z.array(ResearchTrendAngleSchema).min(1),
  competitorGaps: z.array(CompetitorGapSchema).default([]),
  searchKeywords: z.array(ResearchKeywordSchema).min(1),
  recommendedNextStep: z.string().trim().max(400).optional(),
});

export const ResearchAgentRequestSchema = z.object({
  workspaceId: z.string().trim().min(1).optional(),
  channelId: z.string().trim().min(1).optional(),
  niche: z.string().trim().min(2, 'niche is required').max(200),
  audience: z.string().trim().max(200).optional(),
  regionCode: z.string().trim().min(2).max(5).default('US'),
  competitorHandles: z.array(z.string().trim().min(1).max(80)).max(10).default([]),
  competitorSummary: z.string().trim().max(1500).optional(),
  seedKeywords: z.array(z.string().trim().min(1).max(80)).max(15).default([]),
  threadId: z.string().trim().min(1).max(120).optional(),
  preferredProvider: LlmProviderEnum.optional(),
  promptVersion: z.coerce.number().int().positive().optional(),
  requireApproval: z.boolean().optional(),
});

export type ResearchTrendAngle = z.infer<typeof ResearchTrendAngleSchema>;
export type CompetitorGap = z.infer<typeof CompetitorGapSchema>;
export type ResearchKeyword = z.infer<typeof ResearchKeywordSchema>;
export type ResearchAgentOutput = z.infer<typeof ResearchAgentOutputSchema>;
export type ResearchAgentRequestInput = z.infer<typeof ResearchAgentRequestSchema>;

export const IdeaFormatEnum = z.enum(['LONG_FORM', 'SHORTS', 'SERIES']);
export type IdeaFormat = z.infer<typeof IdeaFormatEnum>;

export const IdeaCandidateSchema = z.object({
  titleHook: z.string().trim().min(3).max(160),
  premise: z.string().trim().min(5).max(800),
  targetFormat: IdeaFormatEnum.default('LONG_FORM'),
  curiosityScore: z.number().min(0).max(100).default(75),
  demandScore: z.number().min(0).max(100).default(75),
  noveltyScore: z.number().min(0).max(100).default(75),
  ctrPotentialScore: z.number().min(0).max(100),
  rationale: z.string().trim().min(3).max(600),
  suggestedKeywords: z.array(z.string().trim().min(1)).default([]),
  recommended: z.boolean().default(false),
});

export const IdeaAgentOutputSchema = z.object({
  topic: z.string().trim().min(1).max(200),
  candidates: z.array(IdeaCandidateSchema).min(1),
  topPickTitle: z.string().trim().min(1).max(160),
  rankingStrategy: z.string().trim().max(400).optional(),
});

export const IdeaAgentRequestSchema = z.object({
  workspaceId: z.string().trim().min(1).optional(),
  channelId: z.string().trim().min(1).optional(),
  researchRunId: z.string().trim().min(1).optional(),
  topic: z.string().trim().min(2, 'topic is required').max(200),
  brandVoice: z.string().trim().max(300).optional(),
  targetAudience: z.string().trim().max(200).optional(),
  preferredFormat: IdeaFormatEnum.optional(),
  count: z.coerce.number().int().min(1).max(15).default(5),
  researchContext: z.string().trim().max(2000).optional(),
  threadId: z.string().trim().min(1).max(120).optional(),
  preferredProvider: LlmProviderEnum.optional(),
  promptVersion: z.coerce.number().int().positive().optional(),
  requireApproval: z.boolean().optional(),
});

export type IdeaCandidate = z.infer<typeof IdeaCandidateSchema>;
export type IdeaAgentOutput = z.infer<typeof IdeaAgentOutputSchema>;
export type IdeaAgentRequestInput = z.infer<typeof IdeaAgentRequestSchema>;

export function computeIdeaCompositeScore(scores: {
  curiosityScore: number;
  demandScore: number;
  noveltyScore: number;
  ctrPotentialScore: number;
}): number {
  const weighted =
    scores.curiosityScore * 0.25 +
    scores.demandScore * 0.25 +
    scores.noveltyScore * 0.2 +
    scores.ctrPotentialScore * 0.3;
  return Math.max(0, Math.min(100, Math.round(weighted)));
}

export const ListIdeaInboxQuerySchema = z.object({
  channelId: z.string().trim().min(1).optional(),
  format: IdeaFormatEnum.optional(),
  minScore: z.coerce.number().min(0).max(100).optional(),
  recommendedOnly: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .transform((v) => (typeof v === 'boolean' ? v : v === 'true'))
    .optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

export const PromoteIdeaCandidateRequestSchema = z.object({
  workspaceId: z.string().trim().min(1).optional(),
  channelId: z.string().trim().min(1, 'Channel ID is required'),
  title: z.string().trim().min(1, 'Title cannot be empty').max(100),
  description: z.string().max(5000).optional(),
  tags: z.array(z.string().trim().min(1).max(100)).max(25).optional(),
  targetStatus: VideoPipelineStatusSchema.default(VideoPipelineStatus.IDEA),
  sourceRunId: z.string().trim().min(1).optional(),
  sourceTopic: z.string().trim().max(200).optional(),
});

export type ListIdeaInboxQueryInput = z.infer<typeof ListIdeaInboxQuerySchema>;
export type PromoteIdeaCandidateInput = z.infer<typeof PromoteIdeaCandidateRequestSchema>;

export const ScriptCtaTypeEnum = z.enum([
  'SUBSCRIBE',
  'COMMENT',
  'LEAD_MAGNET',
  'NEXT_VIDEO',
  'PRODUCT',
  'CUSTOM',
]);
export type ScriptCtaType = z.infer<typeof ScriptCtaTypeEnum>;

export const ScriptHookSchema = z.object({
  openingLine: z.string().trim().min(5).max(800),
  visualDirection: z.string().trim().max(400).optional(),
  curiosityLoop: z.string().trim().max(400).optional(),
  estimatedSeconds: z.number().min(3).max(120).default(15),
});

export const ScriptSectionSchema = z.object({
  heading: z.string().trim().min(2).max(160),
  timestampStart: z.string().trim().max(24).optional(),
  estimatedSeconds: z.number().min(5).max(3600).optional(),
  spokenScript: z.string().trim().min(10).max(12000),
  retentionAnchor: z.string().trim().max(400).optional(),
  visualCue: z.string().trim().max(400).optional(),
});

export const ScriptBRollCueSchema = z.object({
  sectionHeading: z.string().trim().max(160).optional(),
  cue: z.string().trim().min(2).max(400),
  timingNote: z.string().trim().max(80).optional(),
});

export const ScriptClosingCtaSchema = z.object({
  ctaType: ScriptCtaTypeEnum.default('NEXT_VIDEO'),
  spokenLine: z.string().trim().min(5).max(1000),
  endScreenAction: z.string().trim().max(400).optional(),
});

export const ScriptAgentOutputSchema = z.object({
  videoTitle: z.string().trim().min(1).max(200),
  hook: ScriptHookSchema,
  sections: z.array(ScriptSectionSchema).min(1),
  bRollCues: z.array(ScriptBRollCueSchema).default([]),
  closingCta: ScriptClosingCtaSchema,
  estimatedWordCount: z.number().int().nonnegative(),
  estimatedDurationSeconds: z.number().int().nonnegative(),
  pacingNotes: z.string().trim().max(500).optional(),
});

export const ScriptAgentRequestSchema = z
  .object({
    workspaceId: z.string().trim().min(1).optional(),
    channelId: z.string().trim().min(1).optional(),
    videoId: z.string().trim().min(1).optional(),
    ideaRunId: z.string().trim().min(1).optional(),
    videoTitle: z.string().trim().min(2, 'videoTitle must be at least 2 characters').max(200).optional(),
    outline: z
      .union([
        z.string().trim().min(2).max(4000),
        z.array(z.string().trim().min(1).max(400)).min(1).max(20),
      ])
      .optional(),
    brandVoice: z.string().trim().max(300).optional(),
    targetMinutes: z.coerce.number().min(0.5).max(120).default(8),
    wordsPerMinute: z.coerce.number().int().min(80).max(240).default(150),
    targetAudience: z.string().trim().max(200).optional(),
    ctaGoal: z.string().trim().max(300).optional(),
    preferredCtaType: ScriptCtaTypeEnum.optional(),
    ideaContext: z.string().trim().max(2000).optional(),
    threadId: z.string().trim().min(1).max(120).optional(),
    preferredProvider: LlmProviderEnum.optional(),
    promptVersion: z.coerce.number().int().positive().optional(),
    requireApproval: z.boolean().optional(),
  })
  .refine(
    (data) => Boolean(data.videoTitle || data.videoId || data.ideaRunId),
    {
      message: 'Either videoTitle, videoId, or ideaRunId must be provided',
      path: ['videoTitle'],
    },
  );

export type ScriptHook = z.infer<typeof ScriptHookSchema>;
export type ScriptSection = z.infer<typeof ScriptSectionSchema>;
export type ScriptBRollCue = z.infer<typeof ScriptBRollCueSchema>;
export type ScriptClosingCta = z.infer<typeof ScriptClosingCtaSchema>;
export type ScriptAgentOutput = z.infer<typeof ScriptAgentOutputSchema>;
export type ScriptAgentRequestInput = z.infer<typeof ScriptAgentRequestSchema>;

export const SeoTitleAngleEnum = z.enum([
  'SEARCH',
  'BROWSE_CTR',
  'HOW_TO',
  'CONTRARIAN',
  'LISTICLE',
]);
export type SeoTitleAngle = z.infer<typeof SeoTitleAngleEnum>;

export const SeoTitleVariantSchema = z.object({
  title: z
    .string()
    .trim()
    .min(3)
    .max(100, 'YouTube video title cannot exceed 100 characters'),
  angle: SeoTitleAngleEnum.default('SEARCH'),
  characterCount: z.number().int().min(1).max(100),
  ctrScore: z.number().min(0).max(100).default(80),
  rationale: z.string().trim().max(400).optional(),
  recommended: z.boolean().default(false),
});

export const SeoChapterMarkerSchema = z.object({
  timestamp: z.string().trim().min(3).max(20),
  title: z.string().trim().min(1).max(120),
});

export const SeoAgentOutputSchema = z.object({
  primaryKeyword: z.string().trim().min(1).max(120),
  titleVariants: z.array(SeoTitleVariantSchema).min(1).max(5),
  recommendedTitle: z.string().trim().min(3).max(100),
  description: z
    .string()
    .trim()
    .min(10)
    .max(5000, 'YouTube video description cannot exceed 5000 characters'),
  tags: z
    .array(z.string().trim().min(1).max(100))
    .max(15)
    .default([])
    .refine(
      (tags) => tags.join(',').length <= 500,
      'Total character count of YouTube tags joined with commas must not exceed 500 characters',
    ),
  chapters: z.array(SeoChapterMarkerSchema).default([]),
  hashtags: z.array(z.string().trim().min(2).max(60)).max(5).default([]),
  seoScore: z.number().int().min(0).max(100).optional(),
});

export const SeoAgentRequestSchema = z
  .object({
    workspaceId: z.string().trim().min(1).optional(),
    channelId: z.string().trim().min(1).optional(),
    videoId: z.string().trim().min(1).optional(),
    scriptRunId: z.string().trim().min(1).optional(),
    videoTitle: z
      .string()
      .trim()
      .min(2, 'videoTitle must be at least 2 characters')
      .max(200)
      .optional(),
    primaryKeyword: z
      .string()
      .trim()
      .min(1, 'primaryKeyword is required')
      .max(120),
    summary: z.string().trim().min(5).max(3000).optional(),
    secondaryKeywords: z.array(z.string().trim().min(1).max(80)).max(15).default([]),
    targetAudience: z.string().trim().max(200).optional(),
    brandVoice: z.string().trim().max(300).optional(),
    includeTimestamps: z.boolean().default(true),
    threadId: z.string().trim().min(1).max(120).optional(),
    preferredProvider: LlmProviderEnum.optional(),
    promptVersion: z.coerce.number().int().positive().optional(),
    requireApproval: z.boolean().optional(),
  })
  .refine(
    (data) => Boolean(data.videoTitle || data.videoId || data.scriptRunId),
    {
      message: 'Either videoTitle, videoId, or scriptRunId must be provided',
      path: ['videoTitle'],
    },
  );

export type SeoTitleVariant = z.infer<typeof SeoTitleVariantSchema>;
export type SeoChapterMarker = z.infer<typeof SeoChapterMarkerSchema>;
export type SeoAgentOutput = z.infer<typeof SeoAgentOutputSchema>;
export type SeoAgentRequestInput = z.infer<typeof SeoAgentRequestSchema>;

export const ThumbnailBriefRequestSchema = z
  .object({
    workspaceId: z.string().trim().min(1).optional(),
    channelId: z.string().trim().min(1).optional(),
    videoId: z.string().trim().min(1).optional(),
    scriptRunId: z.string().trim().min(1).optional(),
    seoRunId: z.string().trim().min(1).optional(),
    videoTitle: z
      .string()
      .trim()
      .min(2, 'videoTitle must be at least 2 characters')
      .max(200)
      .optional(),
    emotionalHook: z.string().trim().max(200).optional(),
    visualStyle: z.string().trim().max(200).optional(),
    targetAudience: z.string().trim().max(200).optional(),
    brandColors: z.array(z.string().trim().min(2).max(30)).max(5).default([]),
    avoidClutter: z.boolean().default(true),
    threadId: z.string().trim().min(1).max(120).optional(),
    preferredProvider: LlmProviderEnum.optional(),
    promptVersion: z.coerce.number().int().positive().optional(),
    requireApproval: z.boolean().optional(),
  })
  .refine(
    (data) =>
      Boolean(data.videoTitle || data.videoId || data.scriptRunId || data.seoRunId),
    {
      message: 'Either videoTitle, videoId, scriptRunId, or seoRunId must be provided',
      path: ['videoTitle'],
    },
  );

export type ThumbnailBriefVariant = z.infer<typeof ThumbnailBriefVariantSchema>;
export type ThumbnailBriefRequestInput = z.infer<typeof ThumbnailBriefRequestSchema>;

export const CalendarCadenceEnum = z.enum([
  'WEEKLY',
  'BIWEEKLY',
  'THREE_PER_WEEK',
  'DAILY',
  'CUSTOM',
]);
export type CalendarCadence = z.infer<typeof CalendarCadenceEnum>;

export const CalendarSlotPriorityEnum = z.enum([
  'ANCHOR',
  'GROWTH',
  'EXPERIMENT',
  'SHORTS_FUNNEL',
]);
export type CalendarSlotPriority = z.infer<typeof CalendarSlotPriorityEnum>;

export const CalendarWeekdayEnum = z.enum([
  'MON',
  'TUE',
  'WED',
  'THU',
  'FRI',
  'SAT',
  'SUN',
]);
export type CalendarWeekday = z.infer<typeof CalendarWeekdayEnum>;

export const CalendarPublishSlotSchema = z.object({
  slotDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'slotDate must be formatted as YYYY-MM-DD'),
  recommendedPublishTimeUtc: z.string().trim().min(4).max(40).optional(),
  dayOfWeek: z.string().trim().min(3).max(20),
  videoId: z.string().trim().min(1).optional(),
  title: z.string().trim().min(2).max(160),
  format: IdeaFormatEnum.default('LONG_FORM'),
  pillar: z.string().trim().min(1).max(80).default('Core Educational'),
  priority: CalendarSlotPriorityEnum.default('GROWTH'),
  rationale: z.string().trim().min(3).max(500),
  conflictResolved: z.boolean().default(false),
});

export const ContentCalendarAgentOutputSchema = z.object({
  horizonDays: z.number().int().min(7).max(90),
  timezone: z.string().trim().min(1).max(60).default('UTC'),
  cadenceSummary: z.string().trim().min(5).max(500),
  slots: z.array(CalendarPublishSlotSchema).min(1),
  spacingWarnings: z.array(z.string().trim().max(240)).default([]),
  pillarBalance: z.record(z.number().int().nonnegative()).default({}),
});

export const ContentCalendarRequestSchema = z.object({
  workspaceId: z.string().trim().min(1).optional(),
  channelId: z.string().trim().min(1).optional(),
  ideaRunId: z.string().trim().min(1).optional(),
  startDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'startDate must be formatted as YYYY-MM-DD')
    .optional(),
  horizonDays: z.coerce.number().int().min(7).max(90).default(28),
  cadence: CalendarCadenceEnum.default('BIWEEKLY'),
  preferredPublishDays: z.array(CalendarWeekdayEnum).max(7).default([]),
  preferredPublishHourUtc: z.coerce.number().int().min(0).max(23).default(15),
  minSpacingDays: z.coerce.number().int().min(1).max(14).default(2),
  timezone: z.string().trim().min(1).max(60).default('UTC'),
  backlogTitles: z.array(z.string().trim().min(2).max(160)).max(25).default([]),
  contentPillars: z.array(z.string().trim().min(1).max(60)).max(10).default([]),
  threadId: z.string().trim().min(1).max(120).optional(),
  preferredProvider: LlmProviderEnum.optional(),
  promptVersion: z.coerce.number().int().positive().optional(),
  requireApproval: z.boolean().optional(),
});

export type CalendarPublishSlot = z.infer<typeof CalendarPublishSlotSchema>;
export type ContentCalendarAgentOutput = z.infer<typeof ContentCalendarAgentOutputSchema>;
export type ContentCalendarRequestInput = z.infer<typeof ContentCalendarRequestSchema>;

export const ModerationActionEnum = z.enum([
  'REPLY',
  'APPROVE',
  'HOLD_FOR_REVIEW',
  'HIDE',
  'REJECT_SPAM',
]);
export type ModerationAction = z.infer<typeof ModerationActionEnum>;

export const ModerationAgentOutputSchema = z.object({
  category: CommentCategorySchema,
  confidence: z.number().min(0).max(1),
  sentimentScore: z.number().min(-1).max(1).default(0),
  suggestedAction: ModerationActionEnum,
  moderationStatus: ModerationStatusSchema.default(ModerationStatus.PENDING_APPROVAL),
  requiresHumanReview: z.boolean().default(true),
  riskFlags: z.array(z.string().trim().min(1).max(80)).default([]),
  reasoning: z.string().trim().max(500).optional(),
  draftReply: z.string().trim().max(500).optional(),
});

export const ModerationAgentRequestSchema = z
  .object({
    workspaceId: z.string().trim().min(1).optional(),
    channelId: z.string().trim().min(1).optional(),
    videoId: z.string().trim().min(1).optional(),
    videoTitle: z.string().trim().min(1).max(200).optional(),
    authorName: z.string().trim().min(1).max(120).optional(),
    commentText: z
      .string()
      .trim()
      .min(1, 'commentText is required')
      .max(5000),
    brandVoice: z.string().trim().max(300).optional(),
    autoRejectSpamThreshold: z.coerce.number().min(0.5).max(1).default(0.85),
    threadId: z.string().trim().min(1).max(120).optional(),
    preferredProvider: LlmProviderEnum.optional(),
    promptVersion: z.coerce.number().int().positive().optional(),
    requireApproval: z.boolean().optional(),
  })
  .refine((data) => Boolean(data.videoTitle || data.videoId), {
    message: 'Either videoTitle or videoId must be provided',
    path: ['videoTitle'],
  });

export type ModerationAgentOutput = z.infer<typeof ModerationAgentOutputSchema>;
export type ModerationAgentRequestInput = z.infer<typeof ModerationAgentRequestSchema>;

export const ReplyToneEnum = z.enum([
  'WARM',
  'CONCISE',
  'TECHNICAL',
  'WITTY',
  'DE_ESCALATE',
]);
export type ReplyTone = z.infer<typeof ReplyToneEnum>;

export const ReplyDraftOptionSchema = z.object({
  replyText: z
    .string()
    .trim()
    .min(2)
    .max(500, 'YouTube reply text cannot exceed 500 characters'),
  tone: ReplyToneEnum.default('WARM'),
  characterCount: z.number().int().min(2).max(500),
  includesCta: z.boolean().default(false),
  recommended: z.boolean().default(false),
  rationale: z.string().trim().max(300).optional(),
});

export const ReplyDraftAgentOutputSchema = z.object({
  commentCategory: CommentCategorySchema.default(CommentCategory.QUESTION),
  recommendedReply: z.string().trim().min(2).max(500),
  draftVariants: z.array(ReplyDraftOptionSchema).min(1).max(3),
  moderationStatus: ModerationStatusSchema.default(ModerationStatus.PENDING_APPROVAL),
  requiresApproval: z.boolean().default(true),
  safetyNotes: z.array(z.string().trim().max(240)).default([]),
});

export const ReplyDraftRequestSchema = z
  .object({
    workspaceId: z.string().trim().min(1).optional(),
    channelId: z.string().trim().min(1).optional(),
    videoId: z.string().trim().min(1).optional(),
    moderationRunId: z.string().trim().min(1).optional(),
    videoTitle: z.string().trim().min(1).max(200).optional(),
    authorName: z.string().trim().min(1).max(120).optional(),
    commentText: z.string().trim().min(1).max(5000).optional(),
    commentCategory: CommentCategorySchema.optional(),
    preferredTone: ReplyToneEnum.default('WARM'),
    brandVoice: z.string().trim().max(300).optional(),
    followUpLink: z.string().trim().max(300).optional(),
    ctaPrompt: z.string().trim().max(240).optional(),
    threadId: z.string().trim().min(1).max(120).optional(),
    preferredProvider: LlmProviderEnum.optional(),
    promptVersion: z.coerce.number().int().positive().optional(),
    requireApproval: z.boolean().optional(),
  })
  .refine((data) => Boolean(data.commentText || data.moderationRunId), {
    message: 'Either commentText or moderationRunId must be provided',
    path: ['commentText'],
  })
  .refine((data) => Boolean(data.videoTitle || data.videoId || data.moderationRunId), {
    message: 'Either videoTitle, videoId, or moderationRunId must be provided',
    path: ['videoTitle'],
  });

export type ReplyDraftOption = z.infer<typeof ReplyDraftOptionSchema>;
export type ReplyDraftAgentOutput = z.infer<typeof ReplyDraftAgentOutputSchema>;
export type ReplyDraftRequestInput = z.infer<typeof ReplyDraftRequestSchema>;

export const AnalyticsImpactLevelEnum = z.enum(['HIGH', 'MEDIUM', 'LOW']);
export type AnalyticsImpactLevel = z.infer<typeof AnalyticsImpactLevelEnum>;

export const AnalyticsExperimentSurfaceEnum = z.enum([
  'THUMBNAIL',
  'TITLE',
  'HOOK',
  'PACING',
  'CTA',
  'SCHEDULE',
]);
export type AnalyticsExperimentSurface = z.infer<typeof AnalyticsExperimentSurfaceEnum>;

export const AnalyticsFindingSchema = z.object({
  title: z.string().trim().min(2).max(160),
  metricName: z.string().trim().max(80).optional(),
  evidence: z.string().trim().min(3).max(400),
  impactLevel: AnalyticsImpactLevelEnum.default('MEDIUM'),
  trend: MetricTrendSchema.optional(),
});

export const AnalyticsExperimentProposalSchema = z.object({
  hypothesis: z.string().trim().min(5).max(400),
  targetSurface: AnalyticsExperimentSurfaceEnum.default('HOOK'),
  expectedImpact: AnalyticsImpactLevelEnum.default('MEDIUM'),
  successMetric: z.string().trim().min(2).max(160),
  priorityScore: z.number().int().min(1).max(100).default(75),
});

export const AnalyticsBenchmarksSchema = z.object({
  overallCtrPercent: z.number().min(0).max(100).optional(),
  averageRetentionPercent: z.number().min(0).max(100).optional(),
  engagementRatePercent: z.number().min(0).max(100).optional(),
  retentionCliffSeconds: z.number().nonnegative().optional(),
  healthScore: z.number().int().min(0).max(100).optional(),
});

export const AnalyticsInsightAgentOutputSchema = z.object({
  windowLabel: z.string().trim().min(1).max(80).default('last 28 days'),
  executiveSummary: z.string().trim().min(10).max(1500),
  wins: z.array(AnalyticsFindingSchema).default([]),
  dropOffRisks: z.array(AnalyticsFindingSchema).default([]),
  nextExperiments: z.array(AnalyticsExperimentProposalSchema).min(1),
  computedBenchmarks: AnalyticsBenchmarksSchema.optional(),
});

export const AnalyticsMetricSnapshotInputSchema = z
  .object({
    views: z.coerce.number().nonnegative().optional(),
    impressions: z.coerce.number().nonnegative().optional(),
    ctrPercent: z.coerce.number().min(0).max(100).optional(),
    averageViewDurationSeconds: z.coerce.number().nonnegative().optional(),
    averageViewPercentage: z.coerce.number().min(0).max(100).optional(),
    watchTimeHours: z.coerce.number().nonnegative().optional(),
    subscribersGained: z.coerce.number().optional(),
    subscribersLost: z.coerce.number().optional(),
    likes: z.coerce.number().nonnegative().optional(),
    comments: z.coerce.number().nonnegative().optional(),
    shares: z.coerce.number().nonnegative().optional(),
    retentionCurve: z
      .array(
        z.object({
          second: z.coerce.number().nonnegative(),
          percentage: z.coerce.number().min(0).max(100),
        }),
      )
      .optional(),
    topVideos: z
      .array(
        z.object({
          title: z.string().trim().min(1).max(200),
          views: z.coerce.number().nonnegative().optional(),
          ctrPercent: z.coerce.number().min(0).max(100).optional(),
          averageViewPercentage: z.coerce.number().min(0).max(100).optional(),
        }),
      )
      .max(20)
      .optional(),
    previousWindow: z.record(z.number()).optional(),
  })
  .passthrough();

export const AnalyticsInsightRequestSchema = z
  .object({
    workspaceId: z.string().trim().min(1).optional(),
    channelId: z.string().trim().min(1).optional(),
    videoId: z.string().trim().min(1).optional(),
    windowLabel: z.string().trim().min(1).max(80).default('last 28 days'),
    focusGoal: z
      .enum(['CTR', 'RETENTION', 'SUBSCRIBER_GROWTH', 'REVENUE', 'OVERALL'])
      .default('OVERALL'),
    metrics: AnalyticsMetricSnapshotInputSchema.optional(),
    threadId: z.string().trim().min(1).max(120).optional(),
    preferredProvider: LlmProviderEnum.optional(),
    promptVersion: z.coerce.number().int().positive().optional(),
    requireApproval: z.boolean().optional(),
  })
  .refine(
    (data) =>
      Boolean(
        (data.metrics && Object.keys(data.metrics).length > 0) ||
          data.channelId ||
          data.videoId,
      ),
    {
      message: 'Either non-empty metrics, channelId, or videoId must be provided',
      path: ['metrics'],
    },
  );

export type AnalyticsFinding = z.infer<typeof AnalyticsFindingSchema>;
export type AnalyticsExperimentProposal = z.infer<typeof AnalyticsExperimentProposalSchema>;
export type AnalyticsBenchmarks = z.infer<typeof AnalyticsBenchmarksSchema>;
export type AnalyticsInsightAgentOutput = z.infer<typeof AnalyticsInsightAgentOutputSchema>;
export type AnalyticsInsightRequestInput = z.infer<typeof AnalyticsInsightRequestSchema>;

export const BrandVoiceFormattingPreferencesSchema = z.object({
  maxTitleChars: z.coerce.number().int().min(20).max(100).default(60),
  includeTimestamps: z.boolean().default(true),
  defaultTargetMinutes: z.coerce.number().min(0.5).max(120).default(8),
});

export const ChannelBrandVoiceProfileSchema = z.object({
  id: z.string().trim().min(1).optional(),
  workspaceId: z.string().trim().min(1),
  channelId: z.string().trim().min(1),
  voiceTone: z.string().trim().min(2).max(300),
  targetAudience: z.string().trim().max(300).default(''),
  corePillars: z.array(z.string().trim().min(1).max(80)).max(15).default([]),
  forbiddenPhrases: z.array(z.string().trim().min(1).max(100)).max(25).default([]),
  preferredCtaStyle: z.string().trim().max(300).default(''),
  signatureHooks: z.array(z.string().trim().min(1).max(200)).max(10).default([]),
  brandColors: z.array(z.string().trim().min(2).max(30)).max(8).default([]),
  formattingPreferences: BrandVoiceFormattingPreferencesSchema.default({}),
  customInstructions: z.string().trim().max(1500).default(''),
  updatedByUserId: z.string().trim().min(1).optional(),
  createdAt: z.date().optional(),
  updatedAt: z.date().optional(),
});

export const UpsertChannelBrandVoiceSchema = z.object({
  voiceTone: z.string().trim().min(2, 'voiceTone is required').max(300),
  targetAudience: z.string().trim().max(300).optional(),
  corePillars: z.array(z.string().trim().min(1).max(80)).max(15).optional(),
  forbiddenPhrases: z.array(z.string().trim().min(1).max(100)).max(25).optional(),
  preferredCtaStyle: z.string().trim().max(300).optional(),
  signatureHooks: z.array(z.string().trim().min(1).max(200)).max(10).optional(),
  brandColors: z.array(z.string().trim().min(2).max(30)).max(8).optional(),
  formattingPreferences: BrandVoiceFormattingPreferencesSchema.partial().optional(),
  customInstructions: z.string().trim().max(1500).optional(),
});

export const AgentMemoryScopeEnum = z.enum(['WORKSPACE', 'CHANNEL', 'VIDEO']);
export type AgentMemoryScope = z.infer<typeof AgentMemoryScopeEnum>;

export const AgentMemoryKindEnum = z.enum([
  'BRAND_STYLE',
  'AUDIENCE_INSIGHT',
  'CONTENT_FACT',
  'EXPERIMENT_LEARNING',
  'MODERATION_RULE',
  'RUN_SUMMARY',
]);
export type AgentMemoryKind = z.infer<typeof AgentMemoryKindEnum>;

export const CreateAgentMemoryRequestSchema = z.object({
  channelId: z.string().trim().min(1).optional(),
  videoId: z.string().trim().min(1).optional(),
  agentType: AgentTypeSchema.optional(),
  scope: AgentMemoryScopeEnum.default('CHANNEL'),
  kind: AgentMemoryKindEnum.default('AUDIENCE_INSIGHT'),
  key: z.string().trim().min(2, 'key is required').max(120),
  content: z.string().trim().min(2, 'content is required').max(2000),
  importance: z.coerce.number().min(0).max(1).default(0.75),
  tags: z.array(z.string().trim().min(1).max(40)).max(10).default([]),
  ttlDays: z.coerce.number().int().min(1).max(3650).optional(),
});

export const ListAgentMemoriesQuerySchema = z.object({
  channelId: z.string().trim().min(1).optional(),
  videoId: z.string().trim().min(1).optional(),
  agentType: AgentTypeSchema.optional(),
  scope: AgentMemoryScopeEnum.optional(),
  kind: AgentMemoryKindEnum.optional(),
  search: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type BrandVoiceFormattingPreferences = z.infer<
  typeof BrandVoiceFormattingPreferencesSchema
>;
export type ChannelBrandVoiceProfile = z.infer<typeof ChannelBrandVoiceProfileSchema>;
export type UpsertChannelBrandVoiceInput = z.infer<typeof UpsertChannelBrandVoiceSchema>;
export type CreateAgentMemoryRequestInput = z.infer<typeof CreateAgentMemoryRequestSchema>;
export type ListAgentMemoriesQueryInput = z.infer<typeof ListAgentMemoriesQuerySchema>;

export const ApprovalDecisionEnum = z.enum([
  'APPROVE',
  'REJECT',
  'REQUEST_REVISION',
]);
export type ApprovalDecision = z.infer<typeof ApprovalDecisionEnum>;

export const ApprovalGateStatusEnum = z.enum([
  'PENDING',
  'APPROVED',
  'REJECTED',
  'REVISION_REQUESTED',
]);
export type ApprovalGateStatus = z.infer<typeof ApprovalGateStatusEnum>;

export const ApprovalReviewMetadataSchema = z.object({
  status: ApprovalGateStatusEnum,
  requestedAt: z.date().optional(),
  reviewedByUserId: z.string().trim().min(1).optional(),
  reviewedAt: z.date().optional(),
  decisionNote: z.string().trim().max(1000).optional(),
  editedOutput: z.record(z.unknown()).optional(),
  revisionInstructions: z.string().trim().max(1500).optional(),
  resumedRunId: z.string().trim().min(1).optional(),
});

export const SubmitAgentApprovalDecisionSchema = z
  .object({
    decision: ApprovalDecisionEnum,
    note: z.string().trim().max(1000).optional(),
    editedOutput: z.record(z.unknown()).optional(),
    revisionInstructions: z.string().trim().max(1500).optional(),
  })
  .refine(
    (data) =>
      data.decision !== 'REQUEST_REVISION' ||
      Boolean(data.revisionInstructions && data.revisionInstructions.trim().length >= 3),
    {
      message: 'revisionInstructions (at least 3 characters) is required when requesting revision',
      path: ['revisionInstructions'],
    },
  );

export const ListPendingApprovalsQuerySchema = z.object({
  agentType: AgentTypeSchema.optional(),
  channelId: z.string().trim().min(1).optional(),
  videoId: z.string().trim().min(1).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type ApprovalReviewMetadata = z.infer<typeof ApprovalReviewMetadataSchema>;
export type SubmitAgentApprovalDecisionInput = z.infer<
  typeof SubmitAgentApprovalDecisionSchema
>;
export type ListPendingApprovalsQueryInput = z.infer<
  typeof ListPendingApprovalsQuerySchema
>;

export const GuardrailSeverityEnum = z.enum(['INFO', 'WARN', 'BLOCK']);
export type GuardrailSeverity = z.infer<typeof GuardrailSeverityEnum>;

export const GuardrailCategoryEnum = z.enum([
  'PROMPT_INJECTION',
  'YOUTUBE_POLICY',
  'PII_OR_SECRET',
  'HATE_OR_ABUSE',
  'BRAND_SAFETY',
  'SPAM_SOLICITATION',
]);
export type GuardrailCategory = z.infer<typeof GuardrailCategoryEnum>;

export const GuardrailViolationSchema = z.object({
  ruleId: z.string().trim().min(1).max(80),
  category: GuardrailCategoryEnum,
  severity: GuardrailSeverityEnum,
  stage: z.enum(['INPUT', 'OUTPUT', 'MANUAL']),
  message: z.string().trim().min(2).max(400),
  matchedSnippet: z.string().trim().max(120).optional(),
  remediationHint: z.string().trim().max(300).optional(),
});

export const GuardrailEvaluationResultSchema = z.object({
  passed: z.boolean(),
  blocked: z.boolean(),
  highestSeverity: z.enum(['NONE', 'INFO', 'WARN', 'BLOCK']),
  sanitizedText: z.string().optional(),
  violations: z.array(GuardrailViolationSchema).default([]),
  checkedAt: z.date().optional(),
});

export const CheckGuardrailsRequestSchema = z
  .object({
    channelId: z.string().trim().min(1).optional(),
    agentType: AgentTypeSchema.optional(),
    stage: z.enum(['INPUT', 'OUTPUT']).default('OUTPUT'),
    text: z.string().trim().min(1).max(20000).optional(),
    payload: z.record(z.unknown()).optional(),
    forbiddenPhrases: z.array(z.string().trim().min(1).max(100)).max(25).default([]),
    strictBrandSafety: z.boolean().default(false),
  })
  .refine(
    (data) =>
      Boolean(data.text || (data.payload && Object.keys(data.payload).length > 0)),
    {
      message: 'Either text or non-empty payload must be provided',
      path: ['text'],
    },
  );

export type GuardrailViolation = z.infer<typeof GuardrailViolationSchema>;
export type GuardrailEvaluationResult = z.infer<typeof GuardrailEvaluationResultSchema>;
export type CheckGuardrailsRequestInput = z.infer<typeof CheckGuardrailsRequestSchema>;

export const AgentEvalAssertionResultSchema = z.object({
  assertionId: z.string().trim().min(1).max(80),
  description: z.string().trim().min(2).max(240),
  passed: z.boolean(),
  details: z.string().trim().max(400).optional(),
});

export const AgentEvalCaseResultSchema = z.object({
  caseId: z.string().trim().min(1).max(80),
  name: z.string().trim().min(2).max(160),
  agentType: AgentTypeSchema,
  tags: z.array(z.string().trim().min(1).max(40)).default([]),
  expectedStatus: AgentRunStatusEnum,
  actualStatus: AgentRunStatusEnum,
  passed: z.boolean(),
  score: z.number().min(0).max(100),
  latencyMs: z.number().nonnegative(),
  tokenUsage: TokenUsageSchema,
  costUsd: z.number().nonnegative(),
  guardrailBlocked: z.boolean(),
  error: z.string().trim().max(500).optional(),
  assertions: z.array(AgentEvalAssertionResultSchema).default([]),
});

export const AgentEvalAgentTypeSummarySchema = z.object({
  total: z.number().int().nonnegative(),
  passed: z.number().int().nonnegative(),
  passRatePercent: z.number().min(0).max(100),
  averageScore: z.number().min(0).max(100),
});

export const AgentEvalSuiteSummarySchema = z.object({
  suiteName: z.string().trim().min(2).max(120),
  executedAt: z.date(),
  totalCases: z.number().int().nonnegative(),
  passedCases: z.number().int().nonnegative(),
  failedCases: z.number().int().nonnegative(),
  passRatePercent: z.number().min(0).max(100),
  averageScore: z.number().min(0).max(100),
  averageLatencyMs: z.number().nonnegative(),
  totalTokens: z.number().int().nonnegative(),
  totalCostUsd: z.number().nonnegative(),
  byAgentType: z.record(AgentEvalAgentTypeSummarySchema),
});

export const RunAgentEvaluationRequestSchema = z.object({
  agentTypes: z.array(AgentTypeSchema).max(9).optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(15).optional(),
  includeSafetyCases: z.boolean().default(true),
  minPassRatePercent: z.coerce.number().min(0).max(100).default(100),
});

export type AgentEvalAssertionResult = z.infer<typeof AgentEvalAssertionResultSchema>;
export type AgentEvalCaseResult = z.infer<typeof AgentEvalCaseResultSchema>;
export type AgentEvalAgentTypeSummary = z.infer<typeof AgentEvalAgentTypeSummarySchema>;
export type AgentEvalSuiteSummary = z.infer<typeof AgentEvalSuiteSummarySchema>;
export type RunAgentEvaluationRequestInput = z.infer<typeof RunAgentEvaluationRequestSchema>;
