import { z } from 'zod';
import { QueueNameSchema } from './job.schema.js';

export enum RealtimeEventType {
  JOB_QUEUED = 'job.queued',
  JOB_ACTIVE = 'job.active',
  JOB_PROGRESS = 'job.progress',
  JOB_COMPLETED = 'job.completed',
  JOB_RETRYING = 'job.retrying',
  JOB_FAILED = 'job.failed',
  JOB_CANCELLED = 'job.cancelled',
  JOB_DEAD_LETTERED = 'job.dead_lettered',
  DLQ_REPLAYED = 'dlq.replayed',
  DLQ_DISCARDED = 'dlq.discarded',
  SCHEDULE_TRIGGERED = 'schedule.triggered',
  NOTIFICATION_CREATED = 'notification.created',
  HEARTBEAT = 'heartbeat',
}

export const RealtimeEventTypeSchema = z.nativeEnum(RealtimeEventType);

export const RealtimeStreamQuerySchema = z.object({
  jobId: z.string().trim().min(1).optional(),
  queueName: QueueNameSchema.optional(),
  events: z.string().trim().min(1).optional(),
  lastEventId: z.string().trim().min(1).optional(),
});

export type RealtimeStreamQueryInput = z.infer<typeof RealtimeStreamQuerySchema>;

export interface RealtimeEventEnvelope<T = Record<string, unknown>> {
  id: string;
  type: RealtimeEventType;
  workspaceId: string;
  jobId?: string;
  queueName?: z.infer<typeof QueueNameSchema>;
  channelId?: string;
  timestamp: string;
  data: T;
}

/**
 * Formats a typed realtime event envelope into a standards-compliant Server-Sent Events (SSE) frame.
 */
export function formatSseFrame(event: RealtimeEventEnvelope): string {
  const safeId = event.id.replace(/[\r\n]/g, '');
  const safeType = String(event.type).replace(/[\r\n]/g, '');
  const payload = JSON.stringify(event);
  return `id: ${safeId}\nevent: ${safeType}\ndata: ${payload}\n\n`;
}

/**
 * Formats an SSE comment keepalive line so proxies and browsers keep the connection open.
 */
export function formatSseComment(comment = 'keepalive'): string {
  return `: ${comment.replace(/[\r\n]/g, ' ')}\n\n`;
}

/**
 * Parses a comma-separated `events` query parameter into a validated Set of RealtimeEventType.
 */
export function parseRealtimeEventFilter(raw?: string): Set<RealtimeEventType> | undefined {
  if (!raw || !raw.trim()) {
    return undefined;
  }

  const allowed = new Set(Object.values(RealtimeEventType));
  const selected = new Set<RealtimeEventType>();
  for (const part of raw.split(',')) {
    const trimmed = part.trim() as RealtimeEventType;
    if (allowed.has(trimmed)) {
      selected.add(trimmed);
    }
  }
  return selected.size > 0 ? selected : undefined;
}
