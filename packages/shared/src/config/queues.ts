import { z } from 'zod';
import { type AppConfig } from './env.schema.js';

export const BaseWorkerPayloadSchema = z
  .object({
    workspaceId: z.string().trim().min(1, 'workspaceId is required'),
    channelId: z.string().trim().min(1).optional(),
    correlationId: z.string().trim().min(1).optional(),
  })
  .passthrough();

export type BaseWorkerPayload = z.infer<typeof BaseWorkerPayloadSchema>;

export enum QueueName {
  VIDEO_UPLOAD = 'yt-video-upload',
  VIDEO_PUBLISH = 'yt-video-publish',
  CHANNEL_SYNC = 'yt-channel-sync',
  AI_GENERATION = 'yt-ai-generation',
  COMMENT_MODERATION = 'yt-comment-moderation',
  ANALYTICS_INGEST = 'yt-analytics-ingest',
  DEAD_LETTER = 'yt-dead-letter',
}

export interface QueueDefinition {
  name: QueueName;
  description: string;
  concurrency: number;
  defaultAttempts: number;
  backoffDelayMs: number;
  removeOnCompleteCount: number;
  removeOnFailCount: number;
  isDeadLetterQueue?: boolean;
}

export const QUEUE_DEFINITIONS: Readonly<Record<QueueName, QueueDefinition>> = {
  [QueueName.VIDEO_UPLOAD]: {
    name: QueueName.VIDEO_UPLOAD,
    description: 'Resumable multi-chunk YouTube video uploads',
    concurrency: 2,
    defaultAttempts: 5,
    backoffDelayMs: 5000,
    removeOnCompleteCount: 200,
    removeOnFailCount: 500,
  },
  [QueueName.VIDEO_PUBLISH]: {
    name: QueueName.VIDEO_PUBLISH,
    description: 'Scheduled and immediate video publishing transitions',
    concurrency: 5,
    defaultAttempts: 4,
    backoffDelayMs: 3000,
    removeOnCompleteCount: 500,
    removeOnFailCount: 500,
  },
  [QueueName.CHANNEL_SYNC]: {
    name: QueueName.CHANNEL_SYNC,
    description: 'Channel metadata, uploads playlist, and batch video hydration',
    concurrency: 3,
    defaultAttempts: 3,
    backoffDelayMs: 4000,
    removeOnCompleteCount: 300,
    removeOnFailCount: 500,
  },
  [QueueName.AI_GENERATION]: {
    name: QueueName.AI_GENERATION,
    description: 'LangGraph AI research, scripting, SEO, and thumbnail brief tasks',
    concurrency: 4,
    defaultAttempts: 3,
    backoffDelayMs: 2500,
    removeOnCompleteCount: 500,
    removeOnFailCount: 500,
  },
  [QueueName.COMMENT_MODERATION]: {
    name: QueueName.COMMENT_MODERATION,
    description: 'YouTube comment ingestion, AI reply drafting, and moderation',
    concurrency: 4,
    defaultAttempts: 3,
    backoffDelayMs: 3000,
    removeOnCompleteCount: 500,
    removeOnFailCount: 500,
  },
  [QueueName.ANALYTICS_INGEST]: {
    name: QueueName.ANALYTICS_INGEST,
    description: 'YouTube Analytics & Reporting API daily snapshots',
    concurrency: 2,
    defaultAttempts: 4,
    backoffDelayMs: 5000,
    removeOnCompleteCount: 200,
    removeOnFailCount: 500,
  },
  [QueueName.DEAD_LETTER]: {
    name: QueueName.DEAD_LETTER,
    description: 'Terminal unrecoverable jobs archived for operator inspection and replay',
    concurrency: 1,
    defaultAttempts: 1,
    backoffDelayMs: 0,
    removeOnCompleteCount: 1000,
    removeOnFailCount: 1000,
    isDeadLetterQueue: true,
  },
};

export interface BullMqRedisConnectionConfig {
  host: string;
  port: number;
  password?: string;
  username?: string;
  db?: number;
  tls?: Record<string, unknown>;
  maxRetriesPerRequest: null;
  enableReadyCheck: false;
}

/**
 * Resolves BullMQ-compatible Redis connection options from validated AppConfig.
 * Always pins `maxRetriesPerRequest: null` as required by BullMQ Workers.
 */
export function buildBullMqRedisOptions(
  appConfig: Pick<AppConfig, 'REDIS_URL' | 'REDIS_HOST' | 'REDIS_PORT' | 'REDIS_PASSWORD'>,
): BullMqRedisConnectionConfig {
  const rawUrl = appConfig.REDIS_URL?.trim();
  if (rawUrl) {
    const parsed = new URL(rawUrl);
    const dbSegment = parsed.pathname.replace(/^\//, '').trim();
    const dbNumber = dbSegment.length > 0 ? Number.parseInt(dbSegment, 10) : undefined;
    return {
      host: parsed.hostname || appConfig.REDIS_HOST,
      port: parsed.port ? Number.parseInt(parsed.port, 10) : appConfig.REDIS_PORT,
      ...(parsed.username ? { username: decodeURIComponent(parsed.username) } : {}),
      ...(parsed.password ? { password: decodeURIComponent(parsed.password) } : {}),
      ...(dbNumber !== undefined && Number.isFinite(dbNumber) ? { db: dbNumber } : {}),
      ...(parsed.protocol === 'rediss:' ? { tls: {} } : {}),
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
    };
  }

  return {
    host: appConfig.REDIS_HOST,
    port: appConfig.REDIS_PORT,
    ...(appConfig.REDIS_PASSWORD ? { password: appConfig.REDIS_PASSWORD } : {}),
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
  };
}

export interface IdempotencyKeyParams {
  workspaceId: string;
  action: string;
  entityId: string;
  channelId?: string;
  windowBucket?: string;
}

/**
 * Produces deterministic key-sorted JSON so payload equivalence checks ignore key ordering.
 */
export function canonicalizeForHash(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeForHash(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const sortedKeys = Object.keys(obj).sort();
  const pairs = sortedKeys
    .filter((k) => obj[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${canonicalizeForHash(obj[k])}`);
  return `{${pairs.join(',')}}`;
}

/**
 * Generates standardized job idempotency keys (`workspaceId:channelId:action:entityId[:window]`).
 */
export function buildJobIdempotencyKey(params: IdempotencyKeyParams): string {
  const parts = [
    params.workspaceId.trim(),
    params.channelId?.trim() || 'global',
    params.action.trim(),
    params.entityId.trim(),
  ];
  if (params.windowBucket && params.windowBucket.trim().length > 0) {
    parts.push(params.windowBucket.trim());
  }
  return parts.join(':');
}
