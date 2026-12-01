import { Redis } from 'ioredis';
import {
  buildBullMqRedisOptions,
  type AppConfig,
  type BullMqRedisConnectionConfig,
} from '@yt-studio/shared';
import { config } from './config.js';

export function getWorkerRedisOptions(
  appConfig: Pick<AppConfig, 'REDIS_URL' | 'REDIS_HOST' | 'REDIS_PORT' | 'REDIS_PASSWORD'> = config,
): BullMqRedisConnectionConfig {
  return buildBullMqRedisOptions(appConfig);
}

/**
 * Creates an `ioredis` client configured specifically for BullMQ blocking commands
 * (`maxRetriesPerRequest: null`, `enableReadyCheck: false`).
 */
export function createWorkerRedisClient(
  appConfig: Pick<AppConfig, 'REDIS_URL' | 'REDIS_HOST' | 'REDIS_PORT' | 'REDIS_PASSWORD'> = config,
): Redis {
  const opts = getWorkerRedisOptions(appConfig);
  return new Redis({
    ...opts,
    lazyConnect: true,
  });
}
