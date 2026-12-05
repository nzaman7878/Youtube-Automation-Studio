import {
  AgentType,
  IdeaAgentOutputSchema,
  VideoPipelineStatus,
  type PromptVariableValues,
} from '@yt-studio/shared';
import { type AgentGraphDefinition } from '../framework/agent-runtime.js';
import { type BaseAgentGraphState } from '../framework/agent-state.js';

function clampScore(value: unknown, fallback = 75): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(0, Math.min(100, Math.round(value)));
}

/**
 * Computes weighted CTR score (45% curiosity + 35% demand + 20% novelty).
 */
export function computeIdeaCompositeCtrScore(scores: {
  curiosityScore: number;
  demandScore: number;
  noveltyScore: number;
}): number {
  const weighted =
    scores.curiosityScore * 0.45 +
    scores.demandScore * 0.35 +
    scores.noveltyScore * 0.2;
  return Math.max(0, Math.min(100, Math.round(weighted)));
}

/**
 * Maps Idea request + optional upstream Research Agent context into `idea.concept_scoring` variables.
 */
export function buildIdeaPromptVariables(
  input: Record<string, unknown>,
  _state?: BaseAgentGraphState,
): PromptVariableValues {
  const baseTopic = typeof input['topic'] === 'string' ? input['topic'].trim() : '';
  const notes: string[] = [];

  if (typeof input['targetAudience'] === 'string' && input['targetAudience'].trim()) {
    notes.push(`Audience: ${input['targetAudience'].trim()}`);
  }
  if (typeof input['preferredFormat'] === 'string' && input['preferredFormat'].trim()) {
    notes.push(`Format focus: ${input['preferredFormat'].trim()}`);
  }
  if (typeof input['count'] === 'number' && Number.isFinite(input['count'])) {
    notes.push(`Target idea count: ${input['count']}`);
  }
  if (typeof input['researchContext'] === 'string' && input['researchContext'].trim()) {
    notes.push(`Research context: ${input['researchContext'].trim()}`);
  }
  if (typeof input['memoryContext'] === 'string' && input['memoryContext'].trim()) {
    notes.push(`Channel memory: ${input['memoryContext'].trim()}`);
  }
  if (Array.isArray(input['recentVideoTitles']) && input['recentVideoTitles'].length > 0) {
    const titles = input['recentVideoTitles']
      .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
      .slice(0, 8);
    if (titles.length > 0) {
      notes.push(`Avoid repeating uploads: ${titles.join(' | ')}`);
    }
  }

  const brandVoice =
    typeof input['brandVoice'] === 'string' && input['brandVoice'].trim()
      ? input['brandVoice'].trim()
      : 'clear, authoritative, and practical';

  return {
    topic: notes.length > 0 ? `${baseTopic} (${notes.join('; ')})` : baseTopic,
    brandVoice,
  };
}

/**
 * Normalizes LLM idea arrays, enforces deterministic weighted scoring, sorts descending by
 * `ctrPotentialScore`, and flags the top pick consistently.
 */
export function normalizeIdeaAgentOutput(
  parsed: Record<string, unknown> | undefined,
  _raw: string,
  state: BaseAgentGraphState,
): Record<string, unknown> {
  if (!parsed) {
    return {};
  }

  const fallbackTopic =
    typeof state.input['topic'] === 'string' && state.input['topic'].trim()
      ? state.input['topic'].trim()
      : 'Creator Video Ideas';

  const rawList = Array.isArray(parsed['candidates'])
    ? parsed['candidates']
    : Array.isArray(parsed['ideas'])
      ? parsed['ideas']
      : [];

  const normalizedCandidates = rawList
    .map((item) => {
      if (typeof item === 'string' && item.trim()) {
        const score = computeIdeaCompositeCtrScore({
          curiosityScore: 76,
          demandScore: 74,
          noveltyScore: 75,
        });
        return {
          titleHook: item.trim().slice(0, 160),
          premise: item.trim(),
          targetFormat: 'LONG_FORM',
          curiosityScore: 76,
          demandScore: 74,
          noveltyScore: 75,
          ctrPotentialScore: score,
          rationale: 'Generated from core topic hook',
          suggestedKeywords: [],
          recommended: false,
        };
      }
      if (!item || typeof item !== 'object') return null;

      const rec = item as Record<string, unknown>;
      const titleHook =
        typeof rec['titleHook'] === 'string'
          ? rec['titleHook'].trim()
          : typeof rec['title'] === 'string'
            ? rec['title'].trim()
            : '';
      if (!titleHook) return null;

      const curiosityScore = clampScore(rec['curiosityScore'], 75);
      const demandScore = clampScore(rec['demandScore'], 75);
      const noveltyScore = clampScore(rec['noveltyScore'], 75);
      const ctrPotentialScore =
        typeof rec['ctrPotentialScore'] === 'number' &&
        Number.isFinite(rec['ctrPotentialScore'])
          ? clampScore(rec['ctrPotentialScore'])
          : computeIdeaCompositeCtrScore({
              curiosityScore,
              demandScore,
              noveltyScore,
            });

      return {
        ...rec,
        titleHook,
        premise:
          typeof rec['premise'] === 'string' && rec['premise'].trim()
            ? rec['premise'].trim()
            : titleHook,
        curiosityScore,
        demandScore,
        noveltyScore,
        ctrPotentialScore,
        rationale:
          typeof rec['rationale'] === 'string' && rec['rationale'].trim()
            ? rec['rationale'].trim()
            : 'Aligned with audience search and browse curiosity',
        suggestedKeywords: Array.isArray(rec['suggestedKeywords'])
          ? rec['suggestedKeywords']
          : [],
      };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
    .sort((a, b) => b.ctrPotentialScore - a.ctrPotentialScore)
    .map((entry, idx) => ({
      ...entry,
      recommended: idx === 0,
    }));

  const topPick = normalizedCandidates[0]?.titleHook ?? '';

  return {
    ...parsed,
    topic:
      typeof parsed['topic'] === 'string' && parsed['topic'].trim()
        ? parsed['topic'].trim()
        : fallbackTopic,
    candidates: normalizedCandidates,
    topPickTitle:
      typeof parsed['topPickTitle'] === 'string' &&
      normalizedCandidates.some((c) => c.titleHook === parsed['topPickTitle'])
        ? parsed['topPickTitle']
        : topPick,
  };
}

export const IDEA_AGENT_DEFINITION: AgentGraphDefinition = {
  agentType: AgentType.IDEA,
  name: 'Idea Generation Agent',
  description:
    'Generates and scores high-CTR YouTube concepts using weighted curiosity, demand, and novelty metrics.',
  promptKey: 'idea.concept_scoring',
  defaultStage: VideoPipelineStatus.IDEA,
  outputSchema: IdeaAgentOutputSchema,
  maxRepairRetries: 1,
  mapInputToPromptVariables: buildIdeaPromptVariables,
  normalizeOutput: normalizeIdeaAgentOutput,
};
