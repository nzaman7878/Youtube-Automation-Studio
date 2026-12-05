import {
  AgentType,
  type AgentMemoryKind,
  type ChannelBrandVoiceProfile,
} from '@yt-studio/shared';

export interface MemorySnippetInput {
  kind: string;
  key: string;
  content: string;
  importance?: number;
}

/**
 * Formats a channel's structured Brand Voice Profile into a concise instruction block
 * consumable across Idea, Script, SEO, Thumbnail, Moderation, and Reply agents.
 */
export function formatBrandVoiceSummary(
  profile: Partial<
    Pick<
      ChannelBrandVoiceProfile,
      | 'voiceTone'
      | 'preferredCtaStyle'
      | 'forbiddenPhrases'
      | 'signatureHooks'
      | 'customInstructions'
    >
  >,
): string {
  const parts: string[] = [];
  if (typeof profile.voiceTone === 'string' && profile.voiceTone.trim()) {
    parts.push(profile.voiceTone.trim());
  }
  if (typeof profile.preferredCtaStyle === 'string' && profile.preferredCtaStyle.trim()) {
    parts.push(`CTA style: ${profile.preferredCtaStyle.trim()}`);
  }
  if (Array.isArray(profile.forbiddenPhrases) && profile.forbiddenPhrases.length > 0) {
    const cleanForbidden = profile.forbiddenPhrases
      .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
      .slice(0, 10);
    if (cleanForbidden.length > 0) {
      parts.push(`Avoid phrases: ${cleanForbidden.join(', ')}`);
    }
  }
  if (Array.isArray(profile.signatureHooks) && profile.signatureHooks.length > 0) {
    const hooks = profile.signatureHooks
      .filter((h): h is string => typeof h === 'string' && h.trim().length > 0)
      .slice(0, 3);
    if (hooks.length > 0) {
      parts.push(`Hook style: ${hooks.join(' / ')}`);
    }
  }
  if (typeof profile.customInstructions === 'string' && profile.customInstructions.trim()) {
    parts.push(profile.customInstructions.trim().slice(0, 400));
  }
  return parts.join('; ').slice(0, 1000);
}

/**
 * Formats and bounds relevant long-term memory entries by importance so prompts stay crisp
 * without overflowing token budgets.
 */
export function formatRelevantMemoriesSummary(
  memories: readonly MemorySnippetInput[],
  maxItems = 5,
  maxChars = 1200,
): string {
  if (memories.length === 0) return '';

  const ranked = [...memories]
    .filter((m) => Boolean(m.key?.trim() && m.content?.trim()))
    .sort((a, b) => (b.importance ?? 0.5) - (a.importance ?? 0.5))
    .slice(0, Math.max(1, maxItems));

  const lines: string[] = [];
  let totalLength = 0;
  for (const item of ranked) {
    const line = `[${item.kind}] ${item.key.trim()}: ${item.content.trim()}`;
    if (totalLength + line.length > maxChars && lines.length > 0) {
      break;
    }
    lines.push(line);
    totalLength += line.length + 3;
  }

  return lines.join(' | ').slice(0, maxChars);
}

/**
 * Extracts a concise long-term learning record from completed agent runs so subsequent
 * workflows benefit automatically from historical Research, Analytics, and Idea decisions.
 */
export function extractMemoryDistillation(
  agentType: AgentType,
  output: Record<string, unknown> | undefined,
): { key: string; kind: AgentMemoryKind; content: string; tags: string[] } | null {
  if (!output) return null;

  if (agentType === AgentType.RESEARCH) {
    const summary =
      typeof output['executiveSummary'] === 'string' ? output['executiveSummary'].trim() : '';
    const niche = typeof output['niche'] === 'string' ? output['niche'].trim() : 'niche';
    if (!summary) return null;
    return {
      key: `latest-research-${niche.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40)}`,
      kind: 'AUDIENCE_INSIGHT',
      content: summary.slice(0, 600),
      tags: ['research', niche.slice(0, 30)],
    };
  }

  if (agentType === AgentType.ANALYTICS) {
    const summary =
      typeof output['executiveSummary'] === 'string' ? output['executiveSummary'].trim() : '';
    const experiments = Array.isArray(output['nextExperiments'])
      ? (output['nextExperiments'] as Array<Record<string, unknown>>)
      : [];
    const topExp =
      typeof experiments[0]?.['hypothesis'] === 'string'
        ? experiments[0]['hypothesis'].trim()
        : '';
    const content = [summary, topExp ? `Top experiment: ${topExp}` : '']
      .filter(Boolean)
      .join(' — ');
    if (!content) return null;
    return {
      key: 'latest-analytics-learning',
      kind: 'EXPERIMENT_LEARNING',
      content: content.slice(0, 600),
      tags: ['analytics', 'retention'],
    };
  }

  if (agentType === AgentType.IDEA) {
    const topPickTitle =
      typeof output['topPickTitle'] === 'string' ? output['topPickTitle'].trim() : '';
    if (!topPickTitle) return null;
    return {
      key: 'latest-top-idea',
      kind: 'CONTENT_FACT',
      content: `Top recommended concept: ${topPickTitle}`,
      tags: ['ideation'],
    };
  }

  return null;
}
