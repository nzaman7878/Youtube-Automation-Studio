import {
  AgentType,
  CalendarSlotPriorityEnum,
  ContentCalendarAgentOutputSchema,
  IdeaFormatEnum,
  VideoPipelineStatus,
  type CalendarSlotPriority,
  type IdeaFormat,
  type PromptVariableValues,
} from '@yt-studio/shared';
import { type AgentGraphDefinition } from '../framework/agent-runtime.js';
import { type BaseAgentGraphState } from '../framework/agent-state.js';

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const WEEKDAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

const VALID_FORMATS = new Set<string>(IdeaFormatEnum.options);
const VALID_PRIORITIES = new Set<string>(CalendarSlotPriorityEnum.options);

function parseUtcDayNumber(dateStr: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utc = Date.UTC(year, month - 1, day);
  if (!Number.isFinite(utc)) return null;
  const verify = new Date(utc);
  if (
    verify.getUTCFullYear() !== year ||
    verify.getUTCMonth() + 1 !== month ||
    verify.getUTCDate() !== day
  ) {
    return null;
  }
  return Math.floor(utc / MS_PER_DAY);
}

function formatDayNumberToIso(dayNum: number): string {
  const date = new Date(dayNum * MS_PER_DAY);
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getUtcDayOfWeekName(isoDate: string): string {
  const dayNum = parseUtcDayNumber(isoDate);
  if (dayNum === null) return 'Monday';
  const dayIdx = new Date(dayNum * MS_PER_DAY).getUTCDay();
  return WEEKDAY_NAMES[dayIdx] ?? 'Monday';
}

/**
 * Resolves the earliest conflict-free UTC date >= `candidateDate` honoring `minSpacingDays`
 * from every occupied/blocked date.
 */
export function resolveConflictFreeSlotDate(params: {
  candidateDate: string;
  occupiedDates: readonly string[];
  minSpacingDays: number;
}): { resolvedDate: string; shifted: boolean } {
  const startDay = parseUtcDayNumber(params.candidateDate);
  if (startDay === null) {
    return { resolvedDate: params.candidateDate, shifted: false };
  }

  const spacing = Math.max(1, Math.min(14, Math.round(params.minSpacingDays || 1)));
  const occupiedDays = params.occupiedDates
    .map(parseUtcDayNumber)
    .filter((d): d is number => d !== null);

  let cursor = startDay;
  for (let guard = 0; guard < 180; guard += 1) {
    const hasConflict = occupiedDays.some((occ) => Math.abs(cursor - occ) < spacing);
    if (!hasConflict) {
      return {
        resolvedDate: formatDayNumberToIso(cursor),
        shifted: cursor !== startDay,
      };
    }
    cursor += 1;
  }

  return { resolvedDate: formatDayNumberToIso(cursor), shifted: true };
}

/**
 * Maps Content Calendar request fields, upstream Idea items, and existing workspace scheduled dates
 * into `calendar.schedule_planner` template variables while leaving required variables absent if omitted.
 */
export function buildContentCalendarPromptVariables(
  input: Record<string, unknown>,
  _state?: BaseAgentGraphState,
): PromptVariableValues {
  const vars: PromptVariableValues = {};

  if (typeof input['channelName'] === 'string' && input['channelName'].trim()) {
    vars['channelName'] = input['channelName'].trim();
  }
  if (typeof input['horizonDays'] === 'number' && Number.isFinite(input['horizonDays'])) {
    vars['horizonDays'] = String(Math.round(input['horizonDays']));
  }
  if (typeof input['cadence'] === 'string' && input['cadence'].trim()) {
    vars['cadence'] = input['cadence'].trim();
  }

  const briefParts: string[] = [];
  if (typeof input['startDate'] === 'string' && input['startDate'].trim()) {
    briefParts.push(`Start date: ${input['startDate'].trim()}`);
  }
  if (typeof input['timezone'] === 'string' && input['timezone'].trim()) {
    briefParts.push(`Timezone: ${input['timezone'].trim()}`);
  }
  if (typeof input['minSpacingDays'] === 'number' && Number.isFinite(input['minSpacingDays'])) {
    briefParts.push(`Min spacing days: ${Math.round(input['minSpacingDays'])}`);
  }
  if (Array.isArray(input['preferredPublishDays']) && input['preferredPublishDays'].length > 0) {
    const days = input['preferredPublishDays'].filter(
      (d): d is string => typeof d === 'string' && d.trim().length > 0,
    );
    if (days.length > 0) {
      briefParts.push(`Preferred publish days: ${days.join(', ')}`);
    }
  }
  if (Array.isArray(input['contentPillars']) && input['contentPillars'].length > 0) {
    const pillars = input['contentPillars'].filter(
      (p): p is string => typeof p === 'string' && p.trim().length > 0,
    );
    if (pillars.length > 0) {
      briefParts.push(`Pillars: ${pillars.join(', ')}`);
    }
  }
  if (Array.isArray(input['backlogTitles']) && input['backlogTitles'].length > 0) {
    const titles = input['backlogTitles']
      .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
      .slice(0, 15);
    if (titles.length > 0) {
      briefParts.push(`Candidate backlog titles: ${titles.join(' | ')}`);
    }
  }
  if (Array.isArray(input['blockedDates']) && input['blockedDates'].length > 0) {
    const blocked = input['blockedDates']
      .filter((d): d is string => typeof d === 'string' && d.trim().length > 0)
      .slice(0, 20);
    if (blocked.length > 0) {
      briefParts.push(`Avoid occupied upload dates: ${blocked.join(', ')}`);
    }
  }
  if (typeof input['schedulingNotes'] === 'string' && input['schedulingNotes'].trim()) {
    briefParts.push(input['schedulingNotes'].trim());
  }

  if (briefParts.length > 0) {
    vars['schedulingBrief'] = briefParts.join('. ');
  }

  return vars;
}

/**
 * Normalizes calendar slots chronologically, enforces `minSpacingDays` against blocked workspace
 * dates + sibling slots, fills UTC publish timestamps, and summarizes content pillar distribution.
 */
export function normalizeContentCalendarOutput(
  parsed: Record<string, unknown> | undefined,
  _raw: string,
  state: BaseAgentGraphState,
): Record<string, unknown> {
  if (!parsed) {
    return {};
  }

  const rawSlots = Array.isArray(parsed['slots']) ? parsed['slots'] : [];
  if (rawSlots.length === 0) {
    return { ...parsed, slots: [] };
  }

  const horizonDays =
    typeof parsed['horizonDays'] === 'number' && Number.isFinite(parsed['horizonDays'])
      ? Math.max(7, Math.min(90, Math.round(parsed['horizonDays'])))
      : typeof state.input['horizonDays'] === 'number' &&
          Number.isFinite(state.input['horizonDays'])
        ? Math.max(7, Math.min(90, Math.round(state.input['horizonDays'])))
        : 28;

  const timezone =
    typeof parsed['timezone'] === 'string' && parsed['timezone'].trim()
      ? parsed['timezone'].trim().slice(0, 60)
      : typeof state.input['timezone'] === 'string' && state.input['timezone'].trim()
        ? state.input['timezone'].trim().slice(0, 60)
        : 'UTC';

  const preferredHour =
    typeof state.input['preferredPublishHourUtc'] === 'number' &&
    Number.isFinite(state.input['preferredPublishHourUtc'])
      ? Math.max(0, Math.min(23, Math.round(state.input['preferredPublishHourUtc'])))
      : 15;
  const hourStr = String(preferredHour).padStart(2, '0');

  const minSpacingDays =
    typeof state.input['minSpacingDays'] === 'number' &&
    Number.isFinite(state.input['minSpacingDays'])
      ? Math.max(1, Math.min(14, Math.round(state.input['minSpacingDays'])))
      : 2;

  const occupiedDates: string[] = Array.isArray(state.input['blockedDates'])
    ? (state.input['blockedDates'] as unknown[]).filter(
        (d): d is string => typeof d === 'string' && parseUtcDayNumber(d) !== null,
      )
    : [];

  const spacingWarnings: string[] = Array.isArray(parsed['spacingWarnings'])
    ? (parsed['spacingWarnings'] as unknown[]).filter(
        (w): w is string => typeof w === 'string' && w.trim().length > 0,
      )
    : [];

  const draftSlots = rawSlots
    .map((entry) => {
      if (!entry || typeof entry !== 'object') return null;
      const rec = entry as Record<string, unknown>;
      const rawDate =
        typeof rec['slotDate'] === 'string'
          ? rec['slotDate'].trim()
          : typeof rec['date'] === 'string'
            ? rec['date'].trim()
            : '';
      if (parseUtcDayNumber(rawDate) === null) return null;

      const title =
        typeof rec['title'] === 'string' && rec['title'].trim()
          ? rec['title'].trim().slice(0, 160)
          : '';
      if (!title) return null;

      const rawFormat =
        typeof rec['format'] === 'string' ? rec['format'].trim().toUpperCase() : undefined;
      const format: IdeaFormat =
        rawFormat && VALID_FORMATS.has(rawFormat) ? (rawFormat as IdeaFormat) : 'LONG_FORM';

      const rawPriority =
        typeof rec['priority'] === 'string' ? rec['priority'].trim().toUpperCase() : undefined;
      const priority: CalendarSlotPriority =
        rawPriority && VALID_PRIORITIES.has(rawPriority)
          ? (rawPriority as CalendarSlotPriority)
          : 'GROWTH';

      const pillar =
        typeof rec['pillar'] === 'string' && rec['pillar'].trim()
          ? rec['pillar'].trim().slice(0, 80)
          : 'Core Educational';

      const rationale =
        typeof rec['rationale'] === 'string' && rec['rationale'].trim()
          ? rec['rationale'].trim().slice(0, 500)
          : `Aligned with ${pillar} cadence window`;

      return {
        ...rec,
        slotDate: rawDate,
        title,
        format,
        pillar,
        priority,
        rationale,
        recommendedPublishTimeUtc:
          typeof rec['recommendedPublishTimeUtc'] === 'string' &&
          rec['recommendedPublishTimeUtc'].trim().length >= 4
            ? rec['recommendedPublishTimeUtc'].trim()
            : undefined,
        conflictResolved: Boolean(rec['conflictResolved']),
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null)
    .sort((a, b) => a.slotDate.localeCompare(b.slotDate));

  const resolvedSlots = draftSlots.map((slot) => {
    const { resolvedDate, shifted } = resolveConflictFreeSlotDate({
      candidateDate: slot.slotDate,
      occupiedDates,
      minSpacingDays,
    });
    occupiedDates.push(resolvedDate);

    if (shifted) {
      spacingWarnings.push(
        `Shifted "${slot.title}" from ${slot.slotDate} to ${resolvedDate} to maintain ${minSpacingDays}-day spacing.`,
      );
    }

    const recommendedPublishTimeUtc =
      !shifted && slot.recommendedPublishTimeUtc
        ? slot.recommendedPublishTimeUtc
        : `${resolvedDate}T${hourStr}:00:00Z`;

    return {
      ...slot,
      slotDate: resolvedDate,
      dayOfWeek: getUtcDayOfWeekName(resolvedDate),
      recommendedPublishTimeUtc,
      conflictResolved: shifted || slot.conflictResolved,
    };
  });

  resolvedSlots.sort((a, b) => a.slotDate.localeCompare(b.slotDate));

  const pillarBalance: Record<string, number> = {};
  for (const slot of resolvedSlots) {
    pillarBalance[slot.pillar] = (pillarBalance[slot.pillar] ?? 0) + 1;
  }

  const cadenceSummary =
    typeof parsed['cadenceSummary'] === 'string' && parsed['cadenceSummary'].trim()
      ? parsed['cadenceSummary'].trim().slice(0, 500)
      : `Planned ${resolvedSlots.length} publish slots over ${horizonDays} days with ${minSpacingDays}-day minimum spacing.`;

  return {
    ...parsed,
    horizonDays,
    timezone,
    cadenceSummary,
    slots: resolvedSlots,
    spacingWarnings: Array.from(new Set(spacingWarnings)).slice(0, 20),
    pillarBalance,
  };
}

export const CONTENT_CALENDAR_AGENT_DEFINITION: AgentGraphDefinition = {
  agentType: AgentType.CONTENT_CALENDAR,
  name: 'Content Calendar Agent',
  description:
    'Plans conflict-free YouTube release schedules across content pillars while honoring spacing rules and backlog priorities.',
  promptKey: 'calendar.schedule_planner',
  defaultStage: VideoPipelineStatus.SCHEDULED,
  outputSchema: ContentCalendarAgentOutputSchema,
  maxRepairRetries: 1,
  mapInputToPromptVariables: buildContentCalendarPromptVariables,
  normalizeOutput: normalizeContentCalendarOutput,
};
