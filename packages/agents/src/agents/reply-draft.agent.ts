import {
  AgentType,
  CommentCategory,
  ModerationStatus,
  ReplyDraftAgentOutputSchema,
  ReplyToneEnum,
  type PromptVariableValues,
  type ReplyTone,
} from '@yt-studio/shared';
import { type AgentGraphDefinition } from '../framework/agent-runtime.js';
import { type BaseAgentGraphState } from '../framework/agent-state.js';
import { normalizeModerationCategory } from './moderation.agent.js';

const MAX_REPLY_CHARS = 500;
const VALID_TONES = new Set<string>(ReplyToneEnum.options);

/**
 * Normalizes whitespace and trims reply copy at a word boundary within YouTube's 500-char limit.
 */
export function trimReplyWithinLimit(raw: string, maxLength = MAX_REPLY_CHARS): string {
  const clean = raw.trim().replace(/^["']|["']$/g, '').replace(/\s+/g, ' ');
  if (clean.length <= maxLength) {
    return clean;
  }

  const sliced = clean.slice(0, maxLength);
  const lastSpace = sliced.lastIndexOf(' ');
  if (lastSpace >= Math.floor(maxLength * 0.6)) {
    return sliced.slice(0, lastSpace).trim();
  }
  return sliced.trim();
}

/**
 * Formats Reply Drafting parameters + optional Moderation run context into `moderation.reply_draft` variables.
 */
export function buildReplyDraftPromptVariables(
  input: Record<string, unknown>,
  _state?: BaseAgentGraphState,
): PromptVariableValues {
  const vars: PromptVariableValues = {};

  if (typeof input['videoTitle'] === 'string' && input['videoTitle'].trim()) {
    vars['videoTitle'] = input['videoTitle'].trim();
  }
  if (typeof input['authorName'] === 'string' && input['authorName'].trim()) {
    vars['authorName'] = input['authorName'].trim();
  }
  if (typeof input['commentText'] === 'string' && input['commentText'].trim()) {
    vars['commentText'] = input['commentText'].trim();
  }

  const contextParts: string[] = [];
  if (typeof input['commentCategory'] === 'string' && input['commentCategory'].trim()) {
    contextParts.push(`Category: ${input['commentCategory'].trim()}`);
  }
  if (typeof input['preferredTone'] === 'string' && input['preferredTone'].trim()) {
    contextParts.push(`Preferred tone: ${input['preferredTone'].trim()}`);
  }
  if (typeof input['brandVoice'] === 'string' && input['brandVoice'].trim()) {
    contextParts.push(`Brand voice: ${input['brandVoice'].trim()}`);
  }
  if (typeof input['channelName'] === 'string' && input['channelName'].trim()) {
    contextParts.push(`Channel: ${input['channelName'].trim()}`);
  }
  if (typeof input['ctaPrompt'] === 'string' && input['ctaPrompt'].trim()) {
    contextParts.push(`Optional CTA goal: ${input['ctaPrompt'].trim()}`);
  }
  if (typeof input['followUpLink'] === 'string' && input['followUpLink'].trim()) {
    contextParts.push(`Reference link: ${input['followUpLink'].trim()}`);
  }
  if (typeof input['memoryContext'] === 'string' && input['memoryContext'].trim()) {
    contextParts.push(`Channel memory: ${input['memoryContext'].trim()}`);
  }

  if (contextParts.length > 0) {
    vars['replyContext'] = contextParts.join('; ');
  }

  return vars;
}

/**
 * Normalizes LLM reply variants (<=500 chars each, <=3 variants), promotes the preferred tone
 * variant as `recommendedReply`, enforces PENDING_APPROVAL review gates, and flags risky categories.
 */
export function normalizeReplyDraftOutput(
  parsed: Record<string, unknown> | undefined,
  _raw: string,
  state: BaseAgentGraphState,
): Record<string, unknown> {
  if (!parsed) {
    return {};
  }

  const resolvedCategory =
    normalizeModerationCategory(parsed['commentCategory']) ??
    normalizeModerationCategory(state.input['commentCategory']) ??
    CommentCategory.QUESTION;

  const preferredToneRaw =
    typeof state.input['preferredTone'] === 'string'
      ? state.input['preferredTone'].trim().toUpperCase()
      : undefined;
  const preferredTone: ReplyTone =
    preferredToneRaw && VALID_TONES.has(preferredToneRaw)
      ? (preferredToneRaw as ReplyTone)
      : resolvedCategory === CommentCategory.CRITIQUE
        ? 'DE_ESCALATE'
        : 'WARM';

  const rawVariants = Array.isArray(parsed['draftVariants'])
    ? parsed['draftVariants']
    : Array.isArray(parsed['variants'])
      ? parsed['variants']
      : [];

  let normalizedVariants = rawVariants
    .map((entry) => {
      if (typeof entry === 'string' && entry.trim()) {
        const replyText = trimReplyWithinLimit(entry);
        if (replyText.length < 2) return null;
        return {
          replyText,
          tone: preferredTone,
          characterCount: replyText.length,
          includesCta: false,
          recommended: false,
        };
      }
      if (!entry || typeof entry !== 'object') return null;

      const rec = entry as Record<string, unknown>;
      const rawText =
        typeof rec['replyText'] === 'string'
          ? rec['replyText']
          : typeof rec['text'] === 'string'
            ? rec['text']
            : '';
      const replyText = trimReplyWithinLimit(rawText);
      if (replyText.length < 2) return null;

      const toneRaw =
        typeof rec['tone'] === 'string'
          ? rec['tone'].trim().toUpperCase().replace(/[\s-]+/g, '_')
          : undefined;
      const tone: ReplyTone =
        toneRaw && VALID_TONES.has(toneRaw) ? (toneRaw as ReplyTone) : preferredTone;

      return {
        ...rec,
        replyText,
        tone,
        characterCount: replyText.length,
        includesCta: Boolean(rec['includesCta']),
        recommended: Boolean(rec['recommended']),
        rationale:
          typeof rec['rationale'] === 'string' && rec['rationale'].trim()
            ? rec['rationale'].trim().slice(0, 300)
            : undefined,
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null)
    .slice(0, 3);

  // If LLM emitted only `recommendedReply` without `draftVariants`, promote it cleanly
  if (
    normalizedVariants.length === 0 &&
    typeof parsed['recommendedReply'] === 'string' &&
    parsed['recommendedReply'].trim().length >= 2
  ) {
    const replyText = trimReplyWithinLimit(parsed['recommendedReply']);
    normalizedVariants = [
      {
        replyText,
        tone: preferredTone,
        characterCount: replyText.length,
        includesCta: false,
        recommended: true,
        rationale: undefined,
      },
    ];
  }

  // If still empty, leave empty so schema validation rejects and triggers repair retry
  if (normalizedVariants.length === 0) {
    return {
      ...parsed,
      commentCategory: resolvedCategory,
      draftVariants: [],
    };
  }

  // Sort preferredTone variant first cleanly without mutating sibling ordering unnecessarily
  const preferredIdx = normalizedVariants.findIndex((v) => v.tone === preferredTone);
  const winningIdx = preferredIdx >= 0 ? preferredIdx : 0;
  normalizedVariants = normalizedVariants.map((variant, idx) => ({
    ...variant,
    recommended: idx === winningIdx,
  }));

  const recommendedReply =
    normalizedVariants[winningIdx]?.replyText ?? normalizedVariants[0]!.replyText;

  const safetyNotes: string[] = Array.isArray(parsed['safetyNotes'])
    ? (parsed['safetyNotes'] as unknown[])
        .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
        .map((s) => s.trim().slice(0, 240))
    : [];

  if (resolvedCategory === CommentCategory.CRITIQUE) {
    safetyNotes.push('Constructive de-escalation applied; review before posting.');
  } else if (
    resolvedCategory === CommentCategory.SPAM ||
    resolvedCategory === CommentCategory.ABUSE
  ) {
    safetyNotes.push(
      'Comment classified as SPAM/ABUSE; manual human review required before replying.',
    );
  }

  return {
    ...parsed,
    commentCategory: resolvedCategory,
    recommendedReply,
    draftVariants: normalizedVariants,
    moderationStatus: ModerationStatus.PENDING_APPROVAL,
    requiresApproval: true,
    safetyNotes: Array.from(new Set(safetyNotes)),
  };
}

export const REPLY_DRAFT_AGENT_DEFINITION: AgentGraphDefinition = {
  agentType: AgentType.REPLY_DRAFTING,
  name: 'Reply Drafting Agent',
  description:
    'Drafts tone-matched YouTube creator reply variants (<=500 chars) grounded in viewer sentiment and brand voice.',
  promptKey: 'moderation.reply_draft',
  outputSchema: ReplyDraftAgentOutputSchema,
  maxRepairRetries: 1,
  mapInputToPromptVariables: buildReplyDraftPromptVariables,
  normalizeOutput: normalizeReplyDraftOutput,
};
