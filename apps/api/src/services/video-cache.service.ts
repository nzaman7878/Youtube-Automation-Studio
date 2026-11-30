import { Redis } from 'ioredis';
import { config } from '../config.js';
import { logger } from '../logger/index.js';
import { type RedisClientLike } from './rate-limit-store.js';

export const DEFAULT_VIDEO_CACHE_TTL_SECONDS = 3600; // 1h TTL per docs/DATABASE.md

export interface IVideoCacheStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds?: number): Promise<void>;
  del(...keys: string[]): Promise<void>;
}

interface InMemoryCacheEntry {
  value: string;
  expiresAtMs: number;
}

/**
 * Deterministic in-process video cache backing unit/integration tests and single-node fallback.
 */
export class InMemoryVideoCacheStore implements IVideoCacheStore {
  private readonly store = new Map<string, InMemoryCacheEntry>();
  private readonly nowProvider: () => number;

  constructor(nowProvider: () => number = () => Date.now()) {
    this.nowProvider = nowProvider;
  }

  public async get(key: string): Promise<string | null> {
    const entry = this.store.get(key);
    if (!entry) {
      return null;
    }

    if (entry.expiresAtMs <= this.nowProvider()) {
      this.store.delete(key);
      return null;
    }

    return entry.value;
  }

  public async set(
    key: string,
    value: string,
    ttlSeconds: number = DEFAULT_VIDEO_CACHE_TTL_SECONDS,
  ): Promise<void> {
    const expiresAtMs = this.nowProvider() + Math.max(1, ttlSeconds) * 1000;
    this.store.set(key, { value, expiresAtMs });
  }

  public async del(...keys: string[]): Promise<void> {
    for (const key of keys) {
      this.store.delete(key);
    }
  }

  public reset(): void {
    this.store.clear();
  }
}

export interface RedisVideoCacheClientLike extends Pick<RedisClientLike, 'get' | 'del'> {
  setex(key: string, seconds: number, value: string): Promise<unknown>;
}

export class RedisVideoCacheStore implements IVideoCacheStore {
  private readonly redis: RedisVideoCacheClientLike;

  constructor(redis: RedisVideoCacheClientLike) {
    this.redis = redis;
  }

  public async get(key: string): Promise<string | null> {
    return this.redis.get(key);
  }

  public async set(
    key: string,
    value: string,
    ttlSeconds: number = DEFAULT_VIDEO_CACHE_TTL_SECONDS,
  ): Promise<void> {
    await this.redis.setex(key, Math.max(1, ttlSeconds), value);
  }

  public async del(...keys: string[]): Promise<void> {
    if (keys.length === 0) {
      return;
    }
    await this.redis.del(...keys);
  }
}

export const inMemoryVideoCacheStore = new InMemoryVideoCacheStore();
let defaultVideoCacheStore: IVideoCacheStore = inMemoryVideoCacheStore;

export function getDefaultVideoCacheStore(): IVideoCacheStore {
  return defaultVideoCacheStore;
}

export function setDefaultVideoCacheStore(store: IVideoCacheStore): void {
  defaultVideoCacheStore = store;
}

export async function initializeRedisVideoCacheStore(
  redisUrl: string = config.REDIS_URL,
): Promise<IVideoCacheStore> {
  if (config.NODE_ENV === 'test') {
    return defaultVideoCacheStore;
  }

  const client = new Redis(redisUrl, {
    lazyConnect: true,
    maxRetriesPerRequest: 2,
    enableReadyCheck: true,
  });

  client.on('error', (err: Error) => {
    logger.warn({ err }, 'Redis video cache store connection error');
  });

  try {
    await client.connect();
    const store = new RedisVideoCacheStore(client);
    setDefaultVideoCacheStore(store);
    logger.info('Redis video cache store initialized');
    return store;
  } catch (err) {
    logger.warn({ err }, 'Redis unavailable for video cache; continuing with in-memory store');
    client.disconnect();
    return defaultVideoCacheStore;
  }
}

export function buildVideoCacheKey(videoId: string): string {
  return `cache:video:${videoId}`;
}

export function buildYouTubeVideoCacheKey(workspaceId: string, youtubeVideoId: string): string {
  return `cache:video:yt:${workspaceId}:${youtubeVideoId}`;
}

export type CachedVideoRecord = Record<string, unknown>;

export class VideoCacheService {
  private readonly storeProvider: () => IVideoCacheStore;
  private readonly ttlSeconds: number;

  constructor(
    storeOrProvider?: IVideoCacheStore | (() => IVideoCacheStore),
    ttlSeconds: number = DEFAULT_VIDEO_CACHE_TTL_SECONDS,
  ) {
    if (typeof storeOrProvider === 'function') {
      this.storeProvider = storeOrProvider;
    } else if (storeOrProvider) {
      this.storeProvider = () => storeOrProvider;
    } else {
      this.storeProvider = getDefaultVideoCacheStore;
    }
    this.ttlSeconds = ttlSeconds;
  }

  public async getById(
    workspaceId: string,
    videoId: string,
  ): Promise<CachedVideoRecord | null> {
    try {
      const raw = await this.storeProvider().get(buildVideoCacheKey(videoId));
      if (!raw) {
        return null;
      }

      const parsed = JSON.parse(raw) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return null;
      }

      const record = parsed as CachedVideoRecord;
      // Enforce strict multi-tenant workspace boundary even on cached entries
      if (record['workspaceId'] !== workspaceId) {
        return null;
      }

      return record;
    } catch (err) {
      logger.warn({ err, videoId, workspaceId }, 'Failed to read cached video payload');
      return null;
    }
  }

  public async getByYouTubeId(
    workspaceId: string,
    youtubeVideoId: string,
  ): Promise<CachedVideoRecord | null> {
    try {
      const mappedId = await this.storeProvider().get(
        buildYouTubeVideoCacheKey(workspaceId, youtubeVideoId),
      );
      if (!mappedId) {
        return null;
      }
      return this.getById(workspaceId, mappedId);
    } catch (err) {
      logger.warn({ err, youtubeVideoId, workspaceId }, 'Failed to read YouTube video cache');
      return null;
    }
  }

  public async setVideo(
    video: CachedVideoRecord,
    ttlSeconds: number = this.ttlSeconds,
  ): Promise<void> {
    const videoId = typeof video['id'] === 'string' ? video['id'] : undefined;
    const workspaceId =
      typeof video['workspaceId'] === 'string' ? video['workspaceId'] : undefined;
    if (!videoId || !workspaceId) {
      return;
    }

    const store = this.storeProvider();
    try {
      await store.set(buildVideoCacheKey(videoId), JSON.stringify(video), ttlSeconds);
      const ytId =
        typeof video['youtubeVideoId'] === 'string' ? video['youtubeVideoId'] : undefined;
      if (ytId) {
        await store.set(buildYouTubeVideoCacheKey(workspaceId, ytId), videoId, ttlSeconds);
      }
    } catch (err) {
      logger.warn({ err, videoId, workspaceId }, 'Failed to write video cache payload');
    }
  }

  public async invalidateVideo(
    workspaceId: string,
    videoId: string,
    youtubeVideoId?: string,
  ): Promise<void> {
    const keys = [buildVideoCacheKey(videoId)];
    if (youtubeVideoId) {
      keys.push(buildYouTubeVideoCacheKey(workspaceId, youtubeVideoId));
    }

    try {
      await this.storeProvider().del(...keys);
    } catch (err) {
      logger.warn({ err, videoId, workspaceId }, 'Failed to invalidate video cache');
    }
  }
}

export const videoCacheService = new VideoCacheService();
