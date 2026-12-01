import { z } from 'zod';
import { QueueNameSchema } from './job.schema.js';

const CRON_ALIASES: Readonly<Record<string, string>> = {
  '@hourly': '0 * * * *',
  '@daily': '0 0 * * *',
  '@midnight': '0 0 * * *',
  '@weekly': '0 0 * * 0',
  '@monthly': '0 0 1 * *',
  '@yearly': '0 0 1 1 *',
  '@annually': '0 0 1 1 *',
};

export interface ParsedCronFields {
  minutes: Set<number>;
  hours: Set<number>;
  daysOfMonth: Set<number>;
  months: Set<number>;
  daysOfWeek: Set<number>;
  domWildcard: boolean;
  dowWildcard: boolean;
}

function parseCronFieldToken(
  token: string,
  min: number,
  max: number,
  normalizeSevenToZero = false,
): number[] {
  const parts = token.split('/');
  if (parts.length > 2) {
    throw new Error(`Invalid cron step syntax '${token}'`);
  }

  const rangePart = parts[0] ?? '';
  const stepPart = parts[1];
  const step = stepPart !== undefined ? Number.parseInt(stepPart, 10) : 1;
  if (!Number.isInteger(step) || step <= 0) {
    throw new Error(`Invalid cron step value '${stepPart}'`);
  }

  let start = min;
  let end = max;

  if (rangePart !== '*') {
    if (rangePart.includes('-')) {
      const bounds = rangePart.split('-');
      if (bounds.length !== 2) {
        throw new Error(`Invalid cron range '${rangePart}'`);
      }
      start = Number.parseInt(bounds[0] ?? '', 10);
      end = Number.parseInt(bounds[1] ?? '', 10);
    } else {
      start = Number.parseInt(rangePart, 10);
      end = start;
      if (stepPart !== undefined) {
        end = max;
      }
    }
  }

  if (
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < min ||
    end > max ||
    start > end
  ) {
    throw new Error(`Cron value out of range [${min}..${max}] in '${token}'`);
  }

  const values: number[] = [];
  for (let v = start; v <= end; v += step) {
    values.push(normalizeSevenToZero && v === 7 ? 0 : v);
  }
  return values;
}

function parseCronFieldList(
  raw: string,
  min: number,
  max: number,
  normalizeSevenToZero = false,
): { values: Set<number>; isWildcard: boolean } {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('Empty cron field');
  }

  const values = new Set<number>();
  for (const segment of trimmed.split(',')) {
    for (const v of parseCronFieldToken(segment.trim(), min, max, normalizeSevenToZero)) {
      values.add(v);
    }
  }

  return {
    values,
    isWildcard: trimmed === '*',
  };
}

/**
 * Parses a standard 5-field cron expression (`min hour dom month dow`) or @alias.
 */
export function parseCronExpression(expression: string): ParsedCronFields {
  const normalizedInput = expression.trim();
  const expanded = CRON_ALIASES[normalizedInput.toLowerCase()] ?? normalizedInput;
  const fields = expanded.split(/\s+/);

  if (fields.length !== 5) {
    throw new Error(
      `Cron expression must contain exactly 5 fields (received ${fields.length})`,
    );
  }

  const [minRaw, hourRaw, domRaw, monthRaw, dowRaw] = fields as [
    string,
    string,
    string,
    string,
    string,
  ];

  const min = parseCronFieldList(minRaw, 0, 59);
  const hour = parseCronFieldList(hourRaw, 0, 23);
  const dom = parseCronFieldList(domRaw, 1, 31);
  const month = parseCronFieldList(monthRaw, 1, 12);
  const dow = parseCronFieldList(dowRaw, 0, 7, true);

  return {
    minutes: min.values,
    hours: hour.values,
    daysOfMonth: dom.values,
    months: month.values,
    daysOfWeek: dow.values,
    domWildcard: dom.isWildcard,
    dowWildcard: dow.isWildcard,
  };
}

export function isValidCronExpression(expression: string): boolean {
  try {
    parseCronExpression(expression);
    return true;
  } catch {
    return false;
  }
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone }).format(new Date(0));
    return true;
  } catch {
    return false;
  }
}

const WEEKDAY_INDEX: Readonly<Record<string, number>> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

function getZonedCalendarParts(
  date: Date,
  timeZone: string,
): { minute: number; hour: number; day: number; month: number; dow: number } {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    weekday: 'short',
    hour: 'numeric',
    minute: 'numeric',
    hourCycle: 'h23',
  });

  const parts = formatter.formatToParts(date);
  let minute = 0;
  let hour = 0;
  let day = 1;
  let month = 1;
  let dow = 0;

  for (const part of parts) {
    if (part.type === 'minute') minute = Number.parseInt(part.value, 10);
    else if (part.type === 'hour') hour = Number.parseInt(part.value, 10) % 24;
    else if (part.type === 'day') day = Number.parseInt(part.value, 10);
    else if (part.type === 'month') month = Number.parseInt(part.value, 10);
    else if (part.type === 'weekday') dow = WEEKDAY_INDEX[part.value] ?? 0;
  }

  return { minute, hour, day, month, dow };
}

/**
 * Computes the next execution Date strictly after `afterDate` matching `expression` in `timeZone`.
 */
export function computeNextCronRun(
  expression: string,
  timeZone = 'UTC',
  afterDate: Date = new Date(),
): Date {
  if (!isValidTimeZone(timeZone)) {
    throw new Error(`Invalid IANA timeZone '${timeZone}'`);
  }

  const parsed = parseCronExpression(expression);

  // Advance to the start of the next whole minute
  const candidateMs = Math.floor(afterDate.getTime() / 60_000) * 60_000 + 60_000;
  const maxMinutesToScan = 60 * 24 * 366; // Up to 1 leap year

  let cursorMs = candidateMs;
  for (let i = 0; i < maxMinutesToScan; i += 1) {
    const candidate = new Date(cursorMs);
    const { minute, hour, day, month, dow } = getZonedCalendarParts(candidate, timeZone);

    if (!parsed.months.has(month)) {
      // Skip 23h ahead safely while respecting timezone offsets
      cursorMs += 60 * 60_000;
      continue;
    }

    const domMatch = parsed.daysOfMonth.has(day);
    const dowMatch = parsed.daysOfWeek.has(dow);
    const dayMatches =
      !parsed.domWildcard && !parsed.dowWildcard
        ? domMatch || dowMatch
        : domMatch && dowMatch;

    if (!dayMatches) {
      cursorMs += 60 * 60_000;
      continue;
    }

    if (!parsed.hours.has(hour)) {
      cursorMs += 60_000;
      continue;
    }

    if (parsed.minutes.has(minute)) {
      return candidate;
    }

    cursorMs += 60_000;
  }

  throw new Error(`Could not find next cron run within 1 year for '${expression}'`);
}

export const CronExpressionSchema = z
  .string()
  .trim()
  .min(1, 'Cron expression is required')
  .refine(isValidCronExpression, 'Invalid 5-field cron expression or alias');

export const TimeZoneSchema = z
  .string()
  .trim()
  .min(1)
  .default('UTC')
  .refine(isValidTimeZone, 'Invalid IANA time zone identifier');

export const ScheduledTaskSchema = z.object({
  id: z.string(),
  workspaceId: z.string().trim().min(1),
  channelId: z.string().trim().min(1).optional(),
  name: z.string().trim().min(1).max(120),
  queueName: QueueNameSchema,
  jobName: z.string().trim().min(1).max(120),
  cronExpression: CronExpressionSchema,
  timezone: TimeZoneSchema,
  payload: z.record(z.unknown()).default({}),
  enabled: z.boolean().default(true),
  nextRunAt: z.date(),
  lastRunAt: z.date().optional(),
  lastJobId: z.string().optional(),
  lastError: z.string().optional(),
  runCount: z.number().int().nonnegative().default(0),
  isDeleted: z.boolean().default(false),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export const CreateScheduledTaskRequestSchema = z.object({
  workspaceId: z.string().trim().min(1).optional(),
  channelId: z.string().trim().min(1).optional(),
  name: z.string().trim().min(1, 'Schedule name is required').max(120),
  queueName: QueueNameSchema,
  jobName: z.string().trim().min(1, 'Job name is required').max(120),
  cronExpression: CronExpressionSchema,
  timezone: TimeZoneSchema,
  payload: z.record(z.unknown()).default({}),
  enabled: z.boolean().default(true),
});

export const UpdateScheduledTaskRequestSchema = z
  .object({
    workspaceId: z.string().trim().min(1).optional(),
    name: z.string().trim().min(1).max(120).optional(),
    cronExpression: CronExpressionSchema.optional(),
    timezone: z
      .string()
      .trim()
      .min(1)
      .refine(isValidTimeZone, 'Invalid IANA time zone identifier')
      .optional(),
    payload: z.record(z.unknown()).optional(),
    enabled: z.boolean().optional(),
  })
  .refine(
    (data) =>
      data.name !== undefined ||
      data.cronExpression !== undefined ||
      data.timezone !== undefined ||
      data.payload !== undefined ||
      data.enabled !== undefined,
    { message: 'At least one schedule field must be provided' },
  );

export const ListScheduledTasksQuerySchema = z.object({
  queueName: QueueNameSchema.optional(),
  enabled: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .transform((v) => v === true || v === 'true')
    .optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type ScheduledTask = z.infer<typeof ScheduledTaskSchema>;
export type CreateScheduledTaskInput = z.infer<typeof CreateScheduledTaskRequestSchema>;
export type UpdateScheduledTaskInput = z.infer<typeof UpdateScheduledTaskRequestSchema>;
export type ListScheduledTasksQueryInput = z.infer<typeof ListScheduledTasksQuerySchema>;
