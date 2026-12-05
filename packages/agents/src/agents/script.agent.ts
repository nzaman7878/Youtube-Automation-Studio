import {
  AgentType,
  ScriptAgentOutputSchema,
  ScriptCtaTypeEnum,
  VideoPipelineStatus,
  type PromptVariableValues,
  type ScriptCtaType,
} from '@yt-studio/shared';
import { type AgentGraphDefinition } from '../framework/agent-runtime.js';
import { type BaseAgentGraphState } from '../framework/agent-state.js';

const DEFAULT_WORDS_PER_MINUTE = 150;
const VALID_CTA_TYPES = new Set<string>(ScriptCtaTypeEnum.options);

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

function formatTimestamp(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function pickFirstString(
  record: Record<string, unknown>,
  keys: readonly string[],
): string | undefined {
  for (const key of keys) {
    const val = record[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  }
  return undefined;
}

function resolveWordsPerMinute(input: Record<string, unknown>): number {
  const raw = input['wordsPerMinute'];
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 80 && raw <= 240) {
    return Math.round(raw);
  }
  return DEFAULT_WORDS_PER_MINUTE;
}

/**
 * Estimates spoken word count and runtime in seconds across hook, body sections, and closing CTA.
 */
export function estimateScriptMetrics(params: {
  hookOpening: string;
  sectionTexts: readonly string[];
  closingCtaLine: string;
  wordsPerMinute?: number;
}): { estimatedWordCount: number; estimatedDurationSeconds: number } {
  const wpm =
    params.wordsPerMinute &&
    Number.isFinite(params.wordsPerMinute) &&
    params.wordsPerMinute >= 80
      ? params.wordsPerMinute
      : DEFAULT_WORDS_PER_MINUTE;

  const estimatedWordCount =
    countWords(params.hookOpening) +
    params.sectionTexts.reduce((sum, text) => sum + countWords(text), 0) +
    countWords(params.closingCtaLine);

  const estimatedDurationSeconds =
    estimatedWordCount > 0
      ? Math.max(15, Math.round((estimatedWordCount / wpm) * 60))
      : 0;

  return { estimatedWordCount, estimatedDurationSeconds };
}

/**
 * Formats Script Agent request parameters and optional upstream Idea/Video context
 * into template variables for `script.hook_structure_cta`.
 */
export function buildScriptPromptVariables(
  input: Record<string, unknown>,
  _state?: BaseAgentGraphState,
): PromptVariableValues {
  const videoTitle =
    typeof input['videoTitle'] === 'string' && input['videoTitle'].trim().length > 0
      ? input['videoTitle'].trim()
      : 'Untitled Creator Video';

  let outlineBase = '';
  if (Array.isArray(input['outline'])) {
    const beats = input['outline']
      .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      .map((beat, idx) => `${idx + 1}. ${beat.trim()}`);
    outlineBase = beats.join(' | ');
  } else if (typeof input['outline'] === 'string' && input['outline'].trim().length > 0) {
    outlineBase = input['outline'].trim();
  }

  if (!outlineBase) {
    outlineBase = '1. Opening Hook | 2. Core Context | 3. Deep Dive Walkthrough | 4. Actionable Takeaways | 5. Closing CTA';
  }

  const contextNotes: string[] = [];
  if (typeof input['channelName'] === 'string' && input['channelName'].trim()) {
    contextNotes.push(`Channel: ${input['channelName'].trim()}`);
  }
  if (typeof input['targetAudience'] === 'string' && input['targetAudience'].trim()) {
    contextNotes.push(`Audience: ${input['targetAudience'].trim()}`);
  }
  if (typeof input['ideaContext'] === 'string' && input['ideaContext'].trim()) {
    contextNotes.push(`Idea brief: ${input['ideaContext'].trim()}`);
  }
  if (typeof input['videoDescription'] === 'string' && input['videoDescription'].trim()) {
    contextNotes.push(`Video notes: ${input['videoDescription'].trim().slice(0, 400)}`);
  }
  if (typeof input['ctaGoal'] === 'string' && input['ctaGoal'].trim()) {
    contextNotes.push(`CTA objective: ${input['ctaGoal'].trim()}`);
  }
  if (typeof input['preferredCtaType'] === 'string' && input['preferredCtaType'].trim()) {
    contextNotes.push(`CTA type: ${input['preferredCtaType'].trim()}`);
  }
  if (typeof input['memoryContext'] === 'string' && input['memoryContext'].trim()) {
    contextNotes.push(`Channel memory: ${input['memoryContext'].trim()}`);
  }

  const targetMinutes =
    typeof input['targetMinutes'] === 'number' && Number.isFinite(input['targetMinutes'])
      ? String(input['targetMinutes'])
      : typeof input['targetMinutes'] === 'string' && input['targetMinutes'].trim()
        ? input['targetMinutes'].trim()
        : '8';

  const brandVoice =
    typeof input['brandVoice'] === 'string' && input['brandVoice'].trim()
      ? input['brandVoice'].trim()
      : 'conversational and energetic';

  return {
    videoTitle,
    outline:
      contextNotes.length > 0
        ? `${outlineBase} (${contextNotes.join('; ')})`
        : outlineBase,
    targetMinutes,
    brandVoice,
  };
}

/**
 * Normalizes LLM script variations, enriches sequential section timestamps and B-roll cues,
 * and computes deterministic word counts and runtime estimates.
 */
export function normalizeScriptAgentOutput(
  parsed: Record<string, unknown> | undefined,
  _raw: string,
  state: BaseAgentGraphState,
): Record<string, unknown> {
  if (!parsed) {
    return {};
  }

  const wpm = resolveWordsPerMinute(state.input);
  const fallbackTitle =
    typeof state.input['videoTitle'] === 'string' && state.input['videoTitle'].trim()
      ? state.input['videoTitle'].trim()
      : 'Untitled Creator Video';

  const preferredCtaRaw =
    typeof state.input['preferredCtaType'] === 'string'
      ? state.input['preferredCtaType'].trim().toUpperCase()
      : undefined;
  const fallbackCtaType: ScriptCtaType =
    preferredCtaRaw && VALID_CTA_TYPES.has(preferredCtaRaw)
      ? (preferredCtaRaw as ScriptCtaType)
      : 'NEXT_VIDEO';

  // Normalize Hook
  const rawHook = parsed['hook'];
  let hookObj: Record<string, unknown> = {};
  if (typeof rawHook === 'string' && rawHook.trim()) {
    hookObj = {
      openingLine: rawHook.trim(),
      estimatedSeconds: 15,
    };
  } else if (rawHook && typeof rawHook === 'object') {
    const rec = rawHook as Record<string, unknown>;
    const openingLine = pickFirstString(rec, [
      'openingLine',
      'line',
      'spokenLine',
      'text',
      'script',
      'hookLine',
    ]);
    const estSec =
      typeof rec['estimatedSeconds'] === 'number' && Number.isFinite(rec['estimatedSeconds'])
        ? Math.max(3, Math.min(120, Math.round(rec['estimatedSeconds'])))
        : Math.max(8, Math.min(45, Math.round((countWords(openingLine ?? '') / wpm) * 60) || 15));

    hookObj = {
      ...rec,
      openingLine,
      estimatedSeconds: estSec,
    };
  }

  // Normalize Sections
  const rawSections = Array.isArray(parsed['sections'])
    ? parsed['sections']
    : Array.isArray(parsed['body'])
      ? parsed['body']
      : Array.isArray(parsed['beats'])
        ? parsed['beats']
        : [];

  let cursorSeconds =
    typeof hookObj['estimatedSeconds'] === 'number' ? hookObj['estimatedSeconds'] : 15;

  const normalizedSections = rawSections
    .map((entry, idx) => {
      if (typeof entry === 'string' && entry.trim()) {
        const spokenScript = entry.trim();
        const estimatedSeconds = Math.max(
          15,
          Math.round((countWords(spokenScript) / wpm) * 60),
        );
        const timestampStart = formatTimestamp(cursorSeconds);
        cursorSeconds += estimatedSeconds;
        return {
          heading: `Section ${idx + 1}`,
          timestampStart,
          estimatedSeconds,
          spokenScript,
          retentionAnchor: undefined,
          visualCue: undefined,
        };
      }
      if (!entry || typeof entry !== 'object') return null;

      const rec = entry as Record<string, unknown>;
      const heading =
        pickFirstString(rec, ['heading', 'title', 'sectionTitle', 'name']) ??
        `Section ${idx + 1}`;
      const spokenScript = pickFirstString(rec, [
        'spokenScript',
        'script',
        'narration',
        'body',
        'content',
      ]);
      if (!spokenScript) return null;

      const estimatedSeconds =
        typeof rec['estimatedSeconds'] === 'number' &&
        Number.isFinite(rec['estimatedSeconds']) &&
        rec['estimatedSeconds'] >= 5
          ? Math.min(3600, Math.round(rec['estimatedSeconds']))
          : Math.max(15, Math.round((countWords(spokenScript) / wpm) * 60));

      const timestampStart =
        pickFirstString(rec, ['timestampStart', 'timestamp', 'startTime']) ??
        formatTimestamp(cursorSeconds);

      cursorSeconds += estimatedSeconds;

      return {
        ...rec,
        heading,
        timestampStart,
        estimatedSeconds,
        spokenScript,
        retentionAnchor: pickFirstString(rec, ['retentionAnchor', 'patternInterrupt']),
        visualCue: pickFirstString(rec, ['visualCue', 'bRoll', 'visualDirection']),
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  // Normalize B-Roll cues (falling back to section visual cues when missing)
  const rawBRoll = Array.isArray(parsed['bRollCues'])
    ? parsed['bRollCues']
    : Array.isArray(parsed['brollCues'])
      ? parsed['brollCues']
      : [];

  let normalizedBRoll = rawBRoll
    .map((entry) => {
      if (typeof entry === 'string' && entry.trim()) {
        return { cue: entry.trim() };
      }
      if (!entry || typeof entry !== 'object') return null;
      const rec = entry as Record<string, unknown>;
      const cue = pickFirstString(rec, ['cue', 'description', 'visual']);
      if (!cue) return null;
      return {
        ...rec,
        cue,
        sectionHeading: pickFirstString(rec, ['sectionHeading', 'section', 'heading']),
        timingNote: pickFirstString(rec, ['timingNote', 'timestamp']),
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  if (normalizedBRoll.length === 0) {
    normalizedBRoll = normalizedSections
      .filter((s) => Boolean(s.visualCue))
      .map((s) => ({
        sectionHeading: s.heading,
        cue: s.visualCue as string,
        timingNote: s.timestampStart,
      }));
  }

  // Normalize Closing CTA
  const rawCta = parsed['closingCta'] ?? parsed['cta'];
  let closingCtaObj: Record<string, unknown> = {};
  if (typeof rawCta === 'string' && rawCta.trim()) {
    closingCtaObj = {
      ctaType: fallbackCtaType,
      spokenLine: rawCta.trim(),
    };
  } else if (rawCta && typeof rawCta === 'object') {
    const rec = rawCta as Record<string, unknown>;
    const rawType =
      typeof rec['ctaType'] === 'string' ? rec['ctaType'].trim().toUpperCase() : undefined;
    const ctaType =
      rawType && VALID_CTA_TYPES.has(rawType)
        ? (rawType as ScriptCtaType)
        : fallbackCtaType;
    const spokenLine = pickFirstString(rec, [
      'spokenLine',
      'line',
      'text',
      'script',
      'cta',
    ]);
    closingCtaObj = {
      ...rec,
      ctaType,
      spokenLine,
    };
  }

  const hookOpening =
    typeof hookObj['openingLine'] === 'string' ? hookObj['openingLine'] : '';
  const closingLine =
    typeof closingCtaObj['spokenLine'] === 'string' ? closingCtaObj['spokenLine'] : '';

  const computedMetrics = estimateScriptMetrics({
    hookOpening,
    sectionTexts: normalizedSections.map((s) => s.spokenScript),
    closingCtaLine: closingLine,
    wordsPerMinute: wpm,
  });

  const estimatedWordCount =
    typeof parsed['estimatedWordCount'] === 'number' &&
    Number.isFinite(parsed['estimatedWordCount']) &&
    parsed['estimatedWordCount'] > 0
      ? Math.round(parsed['estimatedWordCount'])
      : computedMetrics.estimatedWordCount;

  const estimatedDurationSeconds =
    typeof parsed['estimatedDurationSeconds'] === 'number' &&
    Number.isFinite(parsed['estimatedDurationSeconds']) &&
    parsed['estimatedDurationSeconds'] > 0
      ? Math.round(parsed['estimatedDurationSeconds'])
      : computedMetrics.estimatedDurationSeconds;

  return {
    ...parsed,
    videoTitle:
      pickFirstString(parsed, ['videoTitle', 'title']) ?? fallbackTitle,
    hook: hookObj,
    sections: normalizedSections,
    bRollCues: normalizedBRoll,
    closingCta: closingCtaObj,
    estimatedWordCount,
    estimatedDurationSeconds,
  };
}

export const SCRIPT_AGENT_DEFINITION: AgentGraphDefinition = {
  agentType: AgentType.SCRIPT,
  name: 'Script Agent',
  description:
    'Drafts retention-engineered scripts with spoken hook, structured beats, b-roll cues, and closing CTA.',
  promptKey: 'script.hook_structure_cta',
  defaultStage: VideoPipelineStatus.SCRIPTING,
  outputSchema: ScriptAgentOutputSchema,
  maxRepairRetries: 1,
  mapInputToPromptVariables: buildScriptPromptVariables,
  normalizeOutput: normalizeScriptAgentOutput,
};
