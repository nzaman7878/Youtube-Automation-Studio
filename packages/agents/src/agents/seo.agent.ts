import {
  AgentType,
  SeoAgentOutputSchema,
  SeoTitleAngleEnum,
  VideoPipelineStatus,
  type PromptVariableValues,
  type SeoTitleAngle,
} from '@yt-studio/shared';
import { type AgentGraphDefinition } from '../framework/agent-runtime.js';
import { type BaseAgentGraphState } from '../framework/agent-state.js';

const MAX_TITLE_CHARS = 100;
const OPTIMAL_TITLE_CTR_CHARS = 60;
const MAX_DESCRIPTION_CHARS = 5000;
const MAX_TAGS_COUNT = 15;
const MAX_TAGS_JOINED_CHARS = 500;
const VALID_TITLE_ANGLES = new Set<string>(SeoTitleAngleEnum.options);

function clampScore(value: unknown, fallback = 80): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(0, Math.min(100, Math.round(value)));
}

/**
 * Deduplicates tags case-insensitively, trims quotes/# prefixes, and greedily packs them
 * within YouTube's max tag count (15) and joined-character limit (500).
 */
export function packYouTubeTags(
  rawTags: readonly unknown[],
  maxTags = MAX_TAGS_COUNT,
  maxJoinedChars = MAX_TAGS_JOINED_CHARS,
): string[] {
  const packed: string[] = [];
  const seenLower = new Set<string>();
  let currentJoinedLength = 0;

  for (const item of rawTags) {
    if (packed.length >= maxTags) break;
    if (typeof item !== 'string') continue;

    const clean = item.trim().replace(/^#+/, '').replace(/^["']|["']$/g, '').trim().slice(0, 100);
    if (!clean) continue;

    const lower = clean.toLowerCase();
    if (seenLower.has(lower)) continue;

    const addedLength = packed.length === 0 ? clean.length : clean.length + 1; // +1 for comma
    if (currentJoinedLength + addedLength > maxJoinedChars) {
      continue;
    }

    seenLower.add(lower);
    packed.push(clean);
    currentJoinedLength += addedLength;
  }

  return packed;
}

/**
 * Computes an objective 0-100 SEO readiness score factoring keyword placement,
 * CTR title width (<=60 chars ideal), description richness, chapters, and packed tags.
 */
export function computeSeoReadinessScore(params: {
  recommendedTitle: string;
  primaryKeyword: string;
  description: string;
  tags: readonly string[];
  chaptersCount: number;
}): number {
  const titleLower = params.recommendedTitle.toLowerCase();
  const descLower = params.description.toLowerCase();
  const kwLower = params.primaryKeyword.trim().toLowerCase();

  let score = 40;
  if (kwLower && titleLower.includes(kwLower)) score += 20;
  if (params.recommendedTitle.length <= OPTIMAL_TITLE_CTR_CHARS) score += 10;
  if (kwLower && descLower.slice(0, 260).includes(kwLower)) score += 10;
  if (params.description.length >= 150) score += 5;
  if (params.tags.length >= 5) score += 10;
  if (params.chaptersCount >= 2) score += 5;

  return Math.max(0, Math.min(100, Math.round(score)));
}

/**
 * Formats SEO request parameters + optional Script/Video context into `seo.metadata_pack` variables.
 */
export function buildSeoPromptVariables(
  input: Record<string, unknown>,
  _state?: BaseAgentGraphState,
): PromptVariableValues {
  const vars: PromptVariableValues = {};

  const videoTitle =
    typeof input['videoTitle'] === 'string' && input['videoTitle'].trim().length > 0
      ? input['videoTitle'].trim()
      : undefined;
  if (videoTitle) {
    vars['videoTitle'] = videoTitle;
  }

  const primaryKeyword =
    typeof input['primaryKeyword'] === 'string' && input['primaryKeyword'].trim().length > 0
      ? input['primaryKeyword'].trim()
      : undefined;
  if (primaryKeyword) {
    vars['primaryKeyword'] = primaryKeyword;
  }

  const summaryParts: string[] = [];
  if (typeof input['summary'] === 'string' && input['summary'].trim()) {
    summaryParts.push(input['summary'].trim());
  } else if (typeof input['videoDescription'] === 'string' && input['videoDescription'].trim()) {
    summaryParts.push(input['videoDescription'].trim().slice(0, 800));
  }

  if (typeof input['channelName'] === 'string' && input['channelName'].trim()) {
    summaryParts.push(`Channel: ${input['channelName'].trim()}`);
  }
  if (typeof input['targetAudience'] === 'string' && input['targetAudience'].trim()) {
    summaryParts.push(`Audience: ${input['targetAudience'].trim()}`);
  }
  if (typeof input['brandVoice'] === 'string' && input['brandVoice'].trim()) {
    summaryParts.push(`Voice: ${input['brandVoice'].trim()}`);
  }
  if (typeof input['memoryContext'] === 'string' && input['memoryContext'].trim()) {
    summaryParts.push(`Channel memory: ${input['memoryContext'].trim()}`);
  }
  if (Array.isArray(input['secondaryKeywords']) && input['secondaryKeywords'].length > 0) {
    const kws = input['secondaryKeywords']
      .filter((k): k is string => typeof k === 'string' && k.trim().length > 0)
      .slice(0, 10);
    if (kws.length > 0) {
      summaryParts.push(`Secondary keywords: ${kws.join(', ')}`);
    }
  }
  if (input['includeTimestamps'] !== false && Array.isArray(input['chapterHints']) && input['chapterHints'].length > 0) {
    const hints = (input['chapterHints'] as Array<Record<string, unknown>>)
      .map((h) =>
        typeof h?.['timestamp'] === 'string' && typeof h?.['title'] === 'string'
          ? `${h['timestamp']} ${h['title']}`
          : '',
      )
      .filter(Boolean)
      .slice(0, 12);
    if (hints.length > 0) {
      summaryParts.push(`Suggested chapters: ${hints.join(' | ')}`);
    }
  }

  if (summaryParts.length > 0) {
    vars['summary'] = summaryParts.join('. ');
  }

  return vars;
}

/**
 * Normalizes LLM SEO output into strict YouTube metadata limits:
 * - max 3-5 title variants (<=100 chars), ranked descending with top CTR pick marked recommended
 * - description clamped <= 5000 chars
 * - tags deduplicated and packed <= 15 items / <= 500 joined chars
 * - chapter hints preserved and SEO readiness score computed cleanly
 */
export function normalizeSeoAgentOutput(
  parsed: Record<string, unknown> | undefined,
  _raw: string,
  state: BaseAgentGraphState,
): Record<string, unknown> {
  if (!parsed) {
    return {};
  }

  const fallbackTitle =
    typeof state.input['videoTitle'] === 'string' && state.input['videoTitle'].trim()
      ? state.input['videoTitle'].trim().slice(0, MAX_TITLE_CHARS)
      : 'Creator Video Packaging';

  const primaryKeyword =
    typeof parsed['primaryKeyword'] === 'string' && parsed['primaryKeyword'].trim()
      ? parsed['primaryKeyword'].trim().slice(0, 120)
      : typeof state.input['primaryKeyword'] === 'string' && state.input['primaryKeyword'].trim()
        ? state.input['primaryKeyword'].trim().slice(0, 120)
        : fallbackTitle;

  const rawVariants = Array.isArray(parsed['titleVariants'])
    ? parsed['titleVariants']
    : Array.isArray(parsed['titles'])
      ? parsed['titles']
      : [];

  const normalizedVariants = rawVariants
    .map((entry) => {
      if (typeof entry === 'string' && entry.trim()) {
        const title = entry.trim().slice(0, MAX_TITLE_CHARS);
        const withinOptimal = title.length <= OPTIMAL_TITLE_CTR_CHARS;
        return {
          title,
          angle: 'SEARCH' as SeoTitleAngle,
          characterCount: title.length,
          ctrScore: withinOptimal ? 84 : 76,
          rationale: withinOptimal
            ? 'Within ideal 60-char YouTube CTR display window'
            : 'Descriptive title within 100-char YouTube cap',
          recommended: false,
        };
      }
      if (!entry || typeof entry !== 'object') return null;

      const rec = entry as Record<string, unknown>;
      const rawTitle =
        typeof rec['title'] === 'string'
          ? rec['title'].trim()
          : typeof rec['headline'] === 'string'
            ? rec['headline'].trim()
            : '';
      if (!rawTitle) return null;

      const title = rawTitle.slice(0, MAX_TITLE_CHARS);
      const rawAngle =
        typeof rec['angle'] === 'string' ? rec['angle'].trim().toUpperCase() : undefined;
      const angle: SeoTitleAngle =
        rawAngle && VALID_TITLE_ANGLES.has(rawAngle)
          ? (rawAngle as SeoTitleAngle)
          : 'SEARCH';
      const ctrScore = clampScore(rec['ctrScore'], title.length <= OPTIMAL_TITLE_CTR_CHARS ? 85 : 78);

      return {
        ...rec,
        title,
        angle,
        characterCount: title.length,
        ctrScore,
        rationale:
          typeof rec['rationale'] === 'string' && rec['rationale'].trim()
            ? rec['rationale'].trim().slice(0, 400)
            : undefined,
        recommended: Boolean(rec['recommended']),
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null)
    .slice(0, 5)
    .sort((a, b) => {
      if (b.ctrScore !== a.ctrScore) return b.ctrScore - a.ctrScore;
      const aOpt = a.characterCount <= OPTIMAL_TITLE_CTR_CHARS ? 1 : 0;
      const bOpt = b.characterCount <= OPTIMAL_TITLE_CTR_CHARS ? 1 : 0;
      return bOpt - aOpt;
    })
    .map((item, idx) => ({
      ...item,
      recommended: idx === 0,
    }));

  const recommendedTitle =
    normalizedVariants[0]?.title ??
    (typeof parsed['recommendedTitle'] === 'string' && parsed['recommendedTitle'].trim()
      ? parsed['recommendedTitle'].trim().slice(0, MAX_TITLE_CHARS)
      : fallbackTitle);

  const rawDescription =
    typeof parsed['description'] === 'string' ? parsed['description'].trim() : '';
  const description = rawDescription.slice(0, MAX_DESCRIPTION_CHARS);

  const rawTags = Array.isArray(parsed['tags']) ? parsed['tags'] : [];
  const tags = packYouTubeTags(rawTags, MAX_TAGS_COUNT, MAX_TAGS_JOINED_CHARS);

  const rawChapters = Array.isArray(parsed['chapters'])
    ? parsed['chapters']
    : Array.isArray(state.input['chapterHints'])
      ? state.input['chapterHints']
      : [];

  const chapters = (rawChapters as Array<unknown>)
    .map((ch) => {
      if (!ch || typeof ch !== 'object') return null;
      const rec = ch as Record<string, unknown>;
      const ts = typeof rec['timestamp'] === 'string' ? rec['timestamp'].trim() : '';
      const title = typeof rec['title'] === 'string' ? rec['title'].trim() : '';
      if (!ts || !title) return null;
      return { timestamp: ts.slice(0, 20), title: title.slice(0, 120) };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  const rawHashtags = Array.isArray(parsed['hashtags']) ? parsed['hashtags'] : [];
  const hashtags = rawHashtags
    .filter((h): h is string => typeof h === 'string' && h.trim().length > 0)
    .map((h) => {
      const cleaned = h.trim().replace(/\s+/g, '');
      return cleaned.startsWith('#') ? cleaned.slice(0, 60) : `#${cleaned}`.slice(0, 60);
    })
    .slice(0, 5);

  const seoScore =
    typeof parsed['seoScore'] === 'number' && Number.isFinite(parsed['seoScore'])
      ? clampScore(parsed['seoScore'])
      : computeSeoReadinessScore({
          recommendedTitle,
          primaryKeyword,
          description,
          tags,
          chaptersCount: chapters.length,
        });

  return {
    ...parsed,
    primaryKeyword,
    titleVariants: normalizedVariants,
    recommendedTitle,
    description,
    tags,
    chapters,
    hashtags,
    seoScore,
  };
}

export const SEO_AGENT_DEFINITION: AgentGraphDefinition = {
  agentType: AgentType.SEO,
  name: 'SEO Agent',
  description:
    'Generates CTR-focused YouTube title variants, structured descriptions with chapters, and length-compliant tag packs.',
  promptKey: 'seo.metadata_pack',
  defaultStage: VideoPipelineStatus.SEO_REVIEW,
  outputSchema: SeoAgentOutputSchema,
  maxRepairRetries: 1,
  mapInputToPromptVariables: buildSeoPromptVariables,
  normalizeOutput: normalizeSeoAgentOutput,
};
