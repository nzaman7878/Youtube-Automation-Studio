import {
  AgentType,
  CommentCategory,
  ModerationActionEnum,
  ModerationAgentOutputSchema,
  ModerationStatus,
  type ModerationAction,
  type PromptVariableValues,
} from '@yt-studio/shared';
import { type AgentGraphDefinition } from '../framework/agent-runtime.js';
import { type BaseAgentGraphState } from '../framework/agent-state.js';

const CATEGORY_ALIASES: Readonly<Record<string, CommentCategory>> = {
  PRAISE: CommentCategory.PRAISE,
  COMPLIMENT: CommentCategory.PRAISE,
  POSITIVE: CommentCategory.PRAISE,
  APPRECIATION: CommentCategory.PRAISE,
  QUESTION: CommentCategory.QUESTION,
  HELP: CommentCategory.QUESTION,
  SUPPORT: CommentCategory.QUESTION,
  IDEA: CommentCategory.IDEA,
  SUGGESTION: CommentCategory.IDEA,
  REQUEST: CommentCategory.IDEA,
  FEATURE_REQUEST: CommentCategory.IDEA,
  CRITIQUE: CommentCategory.CRITIQUE,
  CRITICISM: CommentCategory.CRITIQUE,
  FEEDBACK: CommentCategory.CRITIQUE,
  NEGATIVE: CommentCategory.CRITIQUE,
  SPAM: CommentCategory.SPAM,
  SCAM: CommentCategory.SPAM,
  PROMO: CommentCategory.SPAM,
  PHISHING: CommentCategory.SPAM,
  BOT: CommentCategory.SPAM,
  ABUSE: CommentCategory.ABUSE,
  TOXIC: CommentCategory.ABUSE,
  HARASSMENT: CommentCategory.ABUSE,
  HATE: CommentCategory.ABUSE,
  PROFANITY: CommentCategory.ABUSE,
};

const VALID_ACTIONS = new Set<string>(ModerationActionEnum.options);

const DEFAULT_SENTIMENT_BY_CATEGORY: Readonly<Record<CommentCategory, number>> = {
  [CommentCategory.PRAISE]: 0.85,
  [CommentCategory.QUESTION]: 0.1,
  [CommentCategory.IDEA]: 0.35,
  [CommentCategory.CRITIQUE]: -0.35,
  [CommentCategory.SPAM]: -0.75,
  [CommentCategory.ABUSE]: -0.95,
};

/**
 * Extracts deterministic moderation risk signals from viewer comment text.
 */
export function detectCommentRiskSignals(commentText: string): string[] {
  const text = commentText.trim();
  if (!text) return [];

  const flags: string[] = [];
  if (/https?:\/\/|bit\.ly\/|tinyurl\.com\/|t\.me\/|wa\.me\//i.test(text)) {
    flags.push('external_url');
  }
  if (/(whatsapp\s*me|telegram|dm\s*me\s*on|guaranteed\s*profit|crypto\s*giveaway)/i.test(text)) {
    flags.push('promo_solicitation');
  }
  const proseWithoutUrls = text.replace(/https?:\/\/\S+/gi, '');
  const letters = proseWithoutUrls.replace(/[^a-zA-Z]/g, '');
  if (letters.length >= 20) {
    const upperCount = (letters.match(/[A-Z]/g) ?? []).length;
    if (upperCount / letters.length >= 0.8) {
      flags.push('all_caps_shouting');
    }
  }
  return flags;
}

/**
 * Maps raw category strings (including synonyms like TOXIC or SUGGESTION) onto CommentCategory.
 */
export function normalizeModerationCategory(raw: unknown): CommentCategory | undefined {
  if (typeof raw !== 'string') return undefined;
  const key = raw.trim().toUpperCase().replace(/[\s-]+/g, '_');
  return CATEGORY_ALIASES[key];
}

/**
 * Resolves deterministic suggestedAction, moderationStatus, and requiresHumanReview
 * from classified category, confidence, and spam auto-reject threshold.
 */
export function resolveModerationPolicy(params: {
  category: CommentCategory;
  confidence: number;
  autoRejectSpamThreshold?: number;
  hasDraftReply?: boolean;
}): {
  suggestedAction: ModerationAction;
  moderationStatus: ModerationStatus;
  requiresHumanReview: boolean;
} {
  const spamThreshold =
    params.autoRejectSpamThreshold && Number.isFinite(params.autoRejectSpamThreshold)
      ? Math.max(0.5, Math.min(1, params.autoRejectSpamThreshold))
      : 0.85;

  switch (params.category) {
    case CommentCategory.ABUSE:
      return {
        suggestedAction: 'HIDE',
        moderationStatus: ModerationStatus.REJECTED,
        requiresHumanReview: true,
      };
    case CommentCategory.SPAM:
      if (params.confidence >= spamThreshold) {
        return {
          suggestedAction: 'REJECT_SPAM',
          moderationStatus: ModerationStatus.REJECTED,
          requiresHumanReview: false,
        };
      }
      return {
        suggestedAction: 'HOLD_FOR_REVIEW',
        moderationStatus: ModerationStatus.PENDING_APPROVAL,
        requiresHumanReview: true,
      };
    case CommentCategory.CRITIQUE:
      return {
        suggestedAction: 'HOLD_FOR_REVIEW',
        moderationStatus: ModerationStatus.PENDING_APPROVAL,
        requiresHumanReview: true,
      };
    case CommentCategory.QUESTION:
    case CommentCategory.IDEA:
      return {
        suggestedAction: 'REPLY',
        moderationStatus: ModerationStatus.PENDING_APPROVAL,
        requiresHumanReview: true,
      };
    case CommentCategory.PRAISE:
      return {
        suggestedAction: params.hasDraftReply ? 'REPLY' : 'APPROVE',
        moderationStatus:
          params.confidence >= 0.7
            ? ModerationStatus.APPROVED
            : ModerationStatus.PENDING_APPROVAL,
        requiresHumanReview: params.confidence < 0.7,
      };
  }
}

/**
 * Formats Moderation inputs + optional channel context into `moderation.comment_classify` variables.
 */
export function buildModerationPromptVariables(
  input: Record<string, unknown>,
  _state?: BaseAgentGraphState,
): PromptVariableValues {
  const vars: PromptVariableValues = {};

  if (typeof input['videoTitle'] === 'string' && input['videoTitle'].trim()) {
    vars['videoTitle'] = input['videoTitle'].trim();
  }
  if (typeof input['commentText'] === 'string' && input['commentText'].trim()) {
    vars['commentText'] = input['commentText'].trim();
  }
  if (typeof input['authorName'] === 'string' && input['authorName'].trim()) {
    vars['authorName'] = input['authorName'].trim();
  }

  const voiceParts: string[] = [];
  if (typeof input['brandVoice'] === 'string' && input['brandVoice'].trim()) {
    voiceParts.push(input['brandVoice'].trim());
  }
  if (typeof input['channelName'] === 'string' && input['channelName'].trim()) {
    voiceParts.push(`channel: ${input['channelName'].trim()}`);
  }
  if (voiceParts.length > 0) {
    vars['brandVoice'] = voiceParts.join(' — ');
  }

  return vars;
}

/**
 * Normalizes LLM classification output into ModerationAgentOutputSchema:
 * - maps synonym labels (`TOXIC` -> `ABUSE`, `SUGGESTION` -> `IDEA`)
 * - clamps confidence [0..1] and sentimentScore [-1..1]
 * - combines deterministic risk signals and strips unsafe reply drafts on SPAM/ABUSE
 */
export function normalizeModerationAgentOutput(
  parsed: Record<string, unknown> | undefined,
  _raw: string,
  state: BaseAgentGraphState,
): Record<string, unknown> {
  if (!parsed) {
    return {};
  }

  const category = normalizeModerationCategory(parsed['category']);
  const rawConfidence = parsed['confidence'];
  if (!category || typeof rawConfidence !== 'number' || !Number.isFinite(rawConfidence)) {
    return { ...parsed };
  }

  const confidence = Math.max(0, Math.min(1, Math.round(rawConfidence * 1000) / 1000));
  const rawSentiment = parsed['sentimentScore'];
  const sentimentScore =
    typeof rawSentiment === 'number' && Number.isFinite(rawSentiment)
      ? Math.max(-1, Math.min(1, Math.round(rawSentiment * 100) / 100))
      : DEFAULT_SENTIMENT_BY_CATEGORY[category];

  const isUnsafeForReply =
    category === CommentCategory.SPAM || category === CommentCategory.ABUSE;
  const rawDraftReply =
    !isUnsafeForReply &&
    typeof parsed['draftReply'] === 'string' &&
    parsed['draftReply'].trim().length > 0
      ? parsed['draftReply'].trim().slice(0, 500)
      : undefined;

  const autoRejectSpamThreshold =
    typeof state.input['autoRejectSpamThreshold'] === 'number'
      ? state.input['autoRejectSpamThreshold']
      : 0.85;

  const policy = resolveModerationPolicy({
    category,
    confidence,
    autoRejectSpamThreshold,
    hasDraftReply: Boolean(rawDraftReply),
  });

  const rawAction =
    typeof parsed['suggestedAction'] === 'string'
      ? parsed['suggestedAction'].trim().toUpperCase().replace(/[\s-]+/g, '_')
      : undefined;
  const suggestedAction: ModerationAction =
    !isUnsafeForReply && rawAction && VALID_ACTIONS.has(rawAction)
      ? (rawAction as ModerationAction)
      : policy.suggestedAction;

  const commentText =
    typeof state.input['commentText'] === 'string' ? state.input['commentText'] : '';
  const deterministicSignals = detectCommentRiskSignals(commentText);
  const llmSignals = Array.isArray(parsed['riskFlags'])
    ? (parsed['riskFlags'] as unknown[]).filter(
        (f): f is string => typeof f === 'string' && f.trim().length > 0,
      )
    : [];
  const riskFlags = Array.from(
    new Set([...deterministicSignals, ...llmSignals.map((f) => f.trim().slice(0, 80))]),
  );

  return {
    ...parsed,
    category,
    confidence,
    sentimentScore,
    suggestedAction,
    moderationStatus: policy.moderationStatus,
    requiresHumanReview: policy.requiresHumanReview,
    riskFlags,
    draftReply: rawDraftReply,
  };
}

export const MODERATION_AGENT_DEFINITION: AgentGraphDefinition = {
  agentType: AgentType.MODERATION,
  name: 'Comment Moderation Agent',
  description:
    'Classifies viewer comments (PRAISE, QUESTION, IDEA, CRITIQUE, SPAM, ABUSE), scores sentiment, and applies safety moderation policies.',
  promptKey: 'moderation.comment_classify',
  outputSchema: ModerationAgentOutputSchema,
  maxRepairRetries: 1,
  mapInputToPromptVariables: buildModerationPromptVariables,
  normalizeOutput: normalizeModerationAgentOutput,
};
