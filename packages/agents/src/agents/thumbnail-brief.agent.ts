import {
  AgentType,
  ThumbnailBriefSchema,
  VideoPipelineStatus,
  type PromptVariableValues,
} from '@yt-studio/shared';
import { type AgentGraphDefinition } from '../framework/agent-runtime.js';
import { type BaseAgentGraphState } from '../framework/agent-state.js';

const MAX_OVERLAY_HEADLINE_CHARS = 30;

function parseHexRgb(color: string): [number, number, number] | null {
  const trimmed = color.trim();
  const sixDigit = /^#([0-9a-fA-F]{6})$/.exec(trimmed);
  if (sixDigit && sixDigit[1]) {
    const hex = sixDigit[1];
    return [
      Number.parseInt(hex.slice(0, 2), 16),
      Number.parseInt(hex.slice(2, 4), 16),
      Number.parseInt(hex.slice(4, 6), 16),
    ];
  }
  const threeDigit = /^#([0-9a-fA-F]{3})$/.exec(trimmed);
  if (threeDigit && threeDigit[1]) {
    const [r, g, b] = threeDigit[1].split('');
    return [
      Number.parseInt(`${r}${r}`, 16),
      Number.parseInt(`${g}${g}`, 16),
      Number.parseInt(`${b}${b}`, 16),
    ];
  }
  return null;
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const linearize = (channel: number): number => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return (
    0.2126 * linearize(r) +
    0.7152 * linearize(g) +
    0.0722 * linearize(b)
  );
}

/**
 * Truncates thumbnail overlay copy at word boundaries within YouTube's 30-character legibility budget.
 */
export function truncateThumbnailHeadline(
  raw: string,
  maxLength = MAX_OVERLAY_HEADLINE_CHARS,
): string {
  const clean = raw.trim().replace(/^["']|["']$/g, '').replace(/\s+/g, ' ');
  if (clean.length <= maxLength) {
    return clean;
  }

  const sliced = clean.slice(0, maxLength);
  const lastSpace = sliced.lastIndexOf(' ');
  if (lastSpace >= Math.floor(maxLength * 0.5)) {
    return sliced.slice(0, lastSpace).trim();
  }
  return sliced.trim();
}

/**
 * Computes a 0-100 visual pop / legibility score from the maximum WCAG contrast ratio
 * among hex colors in the thumbnail palette (falls back to 75 for named colors).
 */
export function computeColorContrastScore(palette: readonly string[]): number {
  const parsedColors = palette
    .map(parseHexRgb)
    .filter((rgb): rgb is [number, number, number] => rgb !== null);

  if (parsedColors.length < 2) {
    return 75;
  }

  let maxRatio = 1;
  for (let i = 0; i < parsedColors.length; i += 1) {
    for (let j = i + 1; j < parsedColors.length; j += 1) {
      const l1 = relativeLuminance(parsedColors[i]!);
      const l2 = relativeLuminance(parsedColors[j]!);
      const lighter = Math.max(l1, l2);
      const darker = Math.min(l1, l2);
      const ratio = (lighter + 0.05) / (darker + 0.05);
      if (ratio > maxRatio) {
        maxRatio = ratio;
      }
    }
  }

  // Map WCAG ratio (1..21) -> 30..100 score; >= 7.0 scores 85+
  if (maxRatio >= 10) return Math.min(100, Math.round(90 + ((maxRatio - 10) / 11) * 10));
  if (maxRatio >= 4.5) return Math.round(74 + ((maxRatio - 4.5) / 5.5) * 16);
  return Math.max(30, Math.round(30 + ((maxRatio - 1) / 3.5) * 44));
}

/**
 * Maps Thumbnail Brief inputs + optional SEO/Script/Channel hints into `thumbnail.brief_generator` variables.
 */
export function buildThumbnailPromptVariables(
  input: Record<string, unknown>,
  _state?: BaseAgentGraphState,
): PromptVariableValues {
  const vars: PromptVariableValues = {};

  if (typeof input['videoTitle'] === 'string' && input['videoTitle'].trim().length > 0) {
    vars['videoTitle'] = input['videoTitle'].trim();
  }

  const baseHook =
    typeof input['emotionalHook'] === 'string' && input['emotionalHook'].trim().length > 0
      ? input['emotionalHook'].trim()
      : 'curiosity gap';

  const artNotes: string[] = [];
  if (typeof input['visualStyle'] === 'string' && input['visualStyle'].trim()) {
    artNotes.push(`style: ${input['visualStyle'].trim()}`);
  }
  if (typeof input['channelName'] === 'string' && input['channelName'].trim()) {
    artNotes.push(`channel: ${input['channelName'].trim()}`);
  }
  if (typeof input['targetAudience'] === 'string' && input['targetAudience'].trim()) {
    artNotes.push(`audience: ${input['targetAudience'].trim()}`);
  }
  if (typeof input['primaryKeyword'] === 'string' && input['primaryKeyword'].trim()) {
    artNotes.push(`keyword focus: ${input['primaryKeyword'].trim()}`);
  }
  if (Array.isArray(input['brandColors']) && input['brandColors'].length > 0) {
    const colors = input['brandColors']
      .filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
      .slice(0, 5);
    if (colors.length > 0) {
      artNotes.push(`brand palette: ${colors.join(', ')}`);
    }
  }
  if (input['avoidClutter'] === true) {
    artNotes.push('keep max 3 focal elements & <=30 char overlay text');
  }

  vars['emotionalHook'] =
    artNotes.length > 0 ? `${baseHook} (${artNotes.join('; ')})` : baseHook;

  return vars;
}

/**
 * Normalizes valid Thumbnail Brief outputs (headline <= 30 chars, normalized palette hex codes,
 * deterministic contrastScore) while preserving missing structural fields so schema validation triggers repair.
 */
export function normalizeThumbnailBriefOutput(
  parsed: Record<string, unknown> | undefined,
  _raw: string,
  _state: BaseAgentGraphState,
): Record<string, unknown> {
  if (!parsed) {
    return {};
  }

  const normalized: Record<string, unknown> = { ...parsed };

  if (Array.isArray(parsed['colorPalette'])) {
    const cleanPalette = parsed['colorPalette']
      .filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
      .map((c) => {
        const trimmed = c.trim();
        return /^#[0-9a-fA-F]{3,6}$/.test(trimmed) ? trimmed.toUpperCase() : trimmed;
      });
    normalized['colorPalette'] = cleanPalette;

    if (
      cleanPalette.length >= 2 &&
      (typeof parsed['contrastScore'] !== 'number' || !Number.isFinite(parsed['contrastScore']))
    ) {
      normalized['contrastScore'] = computeColorContrastScore(cleanPalette);
    }
  }

  if (parsed['typographyBrief'] && typeof parsed['typographyBrief'] === 'object') {
    const typo = { ...(parsed['typographyBrief'] as Record<string, unknown>) };
    if (typeof typo['headline'] === 'string') {
      typo['headline'] = truncateThumbnailHeadline(typo['headline']);
    }
    normalized['typographyBrief'] = typo;
  }

  if (Array.isArray(parsed['abVariantIdeas'])) {
    normalized['abVariantIdeas'] = parsed['abVariantIdeas']
      .slice(0, 3)
      .map((entry) => {
        if (!entry || typeof entry !== 'object') return entry;
        const rec = { ...(entry as Record<string, unknown>) };
        if (typeof rec['headline'] === 'string') {
          rec['headline'] = truncateThumbnailHeadline(rec['headline']);
        }
        return rec;
      });
  }

  return normalized;
}

export const THUMBNAIL_BRIEF_AGENT_DEFINITION: AgentGraphDefinition = {
  agentType: AgentType.THUMBNAIL_BRIEF,
  name: 'Thumbnail Brief Agent',
  description:
    'Designs high-contrast thumbnail creative briefs with focal points, WCAG color contrast scoring, and <=30 char overlay copy.',
  promptKey: 'thumbnail.brief_generator',
  defaultStage: VideoPipelineStatus.ASSET_PREPARATION,
  outputSchema: ThumbnailBriefSchema,
  maxRepairRetries: 1,
  mapInputToPromptVariables: buildThumbnailPromptVariables,
  normalizeOutput: normalizeThumbnailBriefOutput,
};
