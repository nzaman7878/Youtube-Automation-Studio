import {
  AgentType,
  ResearchAgentOutputSchema,
  VideoPipelineStatus,
  type PromptVariableValues,
} from '@yt-studio/shared';
import { type AgentGraphDefinition } from '../framework/agent-runtime.js';
import { type BaseAgentGraphState } from '../framework/agent-state.js';

function readStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
}

/**
 * Formats niche, competitor handles, seed keywords, and existing channel video history into
 * clean prompt variables for `research.trends_competitors`.
 */
export function buildResearchPromptVariables(
  input: Record<string, unknown>,
  _state?: BaseAgentGraphState,
): PromptVariableValues {
  const niche = typeof input['niche'] === 'string' ? input['niche'].trim() : '';
  const channelName =
    typeof input['channelName'] === 'string' && input['channelName'].trim().length > 0
      ? input['channelName'].trim()
      : 'this YouTube channel';
  const audience =
    typeof input['audience'] === 'string' && input['audience'].trim().length > 0
      ? input['audience'].trim()
      : 'general viewers';

  const summaryParts: string[] = [];
  if (typeof input['competitorSummary'] === 'string' && input['competitorSummary'].trim()) {
    summaryParts.push(input['competitorSummary'].trim());
  }

  const handles = readStringArray(input['competitorHandles']);
  if (handles.length > 0) {
    summaryParts.push(`Competitors tracked: ${handles.join(', ')}`);
  }

  const seedKeywords = readStringArray(input['seedKeywords']);
  if (seedKeywords.length > 0) {
    summaryParts.push(`Seed keywords: ${seedKeywords.join(', ')}`);
  }

  const recentVideos = readStringArray(input['recentVideoTitles']);
  if (recentVideos.length > 0) {
    summaryParts.push(
      `Existing channel uploads (avoid duplicate topics): ${recentVideos.slice(0, 10).join(' | ')}`,
    );
  }

  if (typeof input['regionCode'] === 'string' && input['regionCode'].trim()) {
    summaryParts.push(`Region focus: ${input['regionCode'].trim().toUpperCase()}`);
  }
  if (typeof input['memoryContext'] === 'string' && input['memoryContext'].trim()) {
    summaryParts.push(`Channel memory: ${input['memoryContext'].trim()}`);
  }

  return {
    channelName,
    niche,
    audience,
    competitorSummary:
      summaryParts.length > 0 ? summaryParts.join('. ') : 'No competitor notes provided',
  };
}

/**
 * Normalizes minor LLM formatting variations (e.g. flat string keywords/gaps) into ResearchAgentOutputSchema shape.
 */
export function normalizeResearchAgentOutput(
  parsed: Record<string, unknown> | undefined,
  _raw: string,
  state: BaseAgentGraphState,
): Record<string, unknown> {
  if (!parsed) {
    return {};
  }

  const fallbackNiche =
    typeof state.input['niche'] === 'string' && state.input['niche'].trim()
      ? state.input['niche'].trim()
      : 'YouTube Growth';

  const rawKeywords = Array.isArray(parsed['searchKeywords'])
    ? parsed['searchKeywords']
    : [];
  const normalizedKeywords = rawKeywords
    .map((entry) => {
      if (typeof entry === 'string' && entry.trim()) {
        return { keyword: entry.trim(), intent: 'DISCOVERY', priority: 'MEDIUM' };
      }
      return entry;
    })
    .filter(Boolean);

  const rawAngles = Array.isArray(parsed['trendingAngles'])
    ? parsed['trendingAngles']
    : [];
  const normalizedAngles = rawAngles
    .map((entry) => {
      if (typeof entry === 'string' && entry.trim()) {
        return {
          title: entry.trim(),
          angleType: 'TRENDING',
          momentumScore: 75,
          difficulty: 'MEDIUM',
          hookThesis: entry.trim(),
          targetKeywords: [],
        };
      }
      return entry;
    })
    .filter(Boolean);

  const executiveSummary =
    typeof parsed['executiveSummary'] === 'string' && parsed['executiveSummary'].trim()
      ? parsed['executiveSummary'].trim()
      : typeof parsed['summary'] === 'string' && parsed['summary'].trim()
        ? parsed['summary'].trim()
        : `Research insights synthesized for niche "${fallbackNiche}" across ${normalizedAngles.length} trending angles and ${normalizedKeywords.length} search keywords.`;

  return {
    ...parsed,
    niche:
      typeof parsed['niche'] === 'string' && parsed['niche'].trim()
        ? parsed['niche'].trim()
        : fallbackNiche,
    executiveSummary,
    trendingAngles: normalizedAngles,
    competitorGaps: Array.isArray(parsed['competitorGaps'])
      ? parsed['competitorGaps']
      : [],
    searchKeywords: normalizedKeywords,
  };
}

export const RESEARCH_AGENT_DEFINITION: AgentGraphDefinition = {
  agentType: AgentType.RESEARCH,
  name: 'Research Agent',
  description:
    'Researches trending niche angles, competitor gaps, and prioritized YouTube search keywords.',
  promptKey: 'research.trends_competitors',
  defaultStage: VideoPipelineStatus.RESEARCH,
  outputSchema: ResearchAgentOutputSchema,
  maxRepairRetries: 1,
  mapInputToPromptVariables: buildResearchPromptVariables,
  normalizeOutput: normalizeResearchAgentOutput,
};
