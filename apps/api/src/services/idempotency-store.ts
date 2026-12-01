import { Redis } from 'ioredis';
import { config } from '../config.js';
import { logger } from '../logger/index.js';
import { type RedisClientLike } from './rate-limit-store.js';

export const DEFAULT_IDEMPOTENCY_TTL_SECONDS = 24 * 60 * 60; // 24 hours
export const DEFAULT_LOCK_TTL_SECONDS = 30;

export interface IIdempotencyStore {
  acquireLock(key: string, token: string, ttlSeconds: number): Promise<boolean>;
  releaseLock(key: string, token: string): Promise<boolean>;
  getRecord(key: string): Promise<string | null>;
  setRecord(key: string, value: string, ttlSeconds: number): Promise<void>;
  deleteRecord(key: string): Promise<void>;
}

interface StoredValue {
  value: string;
  expiresAtMs: number;
}

const RELEASE_LOCK_LUA = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
else
  return 0
end
`;

/**
 * Deterministic in-memory lock and idempotency store for unit/integration tests.
 */
export class InMemoryIdempotencyStore implements IIdempotencyStore {
  private readonly locks = new Map<string, StoredValue>();
  private readonly records = new Map<string, StoredValue>();
  private readonly nowProvider: () => number;

  constructor(nowProvider: () => number = () => Date.now()) {
    this.nowProvider = nowProvider;
  }

  public async acquireLock(
    key: string,
    token: string,
    ttlSeconds: number,
  ): Promise<boolean> {
    const now = this.nowProvider();
    const existing = this.locks.get(key);
    if (existing && existing.expiresAtMs > now) {
      return false;
    }

    this.locks.set(key, {
      value: token,
      expiresAtMs: now + Math.max(1, ttlSeconds) * 1000,
    });
    return true;
  }

  public async releaseLock(key: string, token: string): Promise<boolean> {
    const existing = this.locks.get(key);
    if (!existing || existing.value !== token) {
      return false;
    }
    this.locks.delete(key);
    return true;
  }

  public async getRecord(key: string): Promise<string | null> {
    const entry = this.records.get(key);
    if (!entry) {
      return null;
    }
    if (entry.expiresAtMs <= this.nowProvider()) {
      this.records.delete(key);
      return null;
    }
    return entry.value;
  }

  public async setRecord(
    key: string,
    value: string,
    ttlSeconds: number,
  ): Promise<void> {
    this.records.set(key, {
      value,
      expiresAtMs: this.nowProvider() + Math.max(1, ttlSeconds) * 1000,
    });
  }

  public async deleteRecord(key: string): Promise<void> {
    this.records.delete(key);
  }

  public reset(): void {
    this.locks.clear();
    this.records.clear();
  }
}

export interface RedisIdempotencyClientLike
  extends Pick<RedisClientLike, 'get' | 'del' | 'eval'> {
  set(
    key: string,
    value: string,
    expiryMode: 'EX',
    time: number,
    setMode?: 'NX',
  ): Promise<unknown>;
  setex(key: string, seconds: number, value: string): Promise<unknown>;
}

/**
 * Atomic Redis SET NX EX + Lua compare-and-delete distributed lock & idempotency store.
 */
export class RedisIdempotencyStore implements IIdempotencyStore {
  private readonly redis: RedisIdempotencyClientLike;

  constructor(redis: RedisIdempotencyClientLike) {
    this.redis = redis;
  }

  public async acquireLock(
    key: string,
    token: string,
    ttlSeconds: number,
  ): Promise<boolean> {
    const res = await this.redis.set(
      key,
      token,
      'EX',
      Math.max(1, ttlSeconds),
      'NX',
    );
    return res === 'OK';
  }

  public async releaseLock(key: string, token: string): Promise<boolean> {
    const res = await this.redis.eval(RELEASE_LOCK_LUA, 1, key, token);
    return Number(res) === 1;
  }

  public async getRecord(key: string): Promise<string | null> {
    return this.redis.get(key);
  }

  public async setRecord(
    key: string,
    value: string,
    ttlSeconds: number,
  ): Promise<void> {
    await this.redis.setex(key, Math.max(1, ttlSeconds), value);
  }

  public async deleteRecord(key: string): Promise<void> {
    await this.redis.del(key);
  }
}

export const inMemoryIdempotencyStore = new InMemoryIdempotencyStore();
let defaultIdempotencyStore: IIdempotencyStore = inMemoryIdempotencyStore;

export function getDefaultIdempotencyStore(): IIdempotencyStore {
  return defaultIdempotencyStore;
}

export function setDefaultIdempotencyStore(store: IIdempotencyStore): void {
  defaultIdempotencyStore = store;
}

export async function initializeRedisIdempotencyStore(
  redisUrl: string = config.REDIS_URL,
): Promise<IIdempotencyStore> {
  if (config.NODE_ENV === 'test') {
    return defaultIdempotencyStore;
  }

  const client = new Redis(redisUrl, {
    lazyConnect: true,
    maxRetriesPerRequest: 2,
    enableReadyCheck: true,
  });

  client.on('error', (err: Error) => {
    logger.warn({ err }, 'Redis idempotency store connection error');
  });

  try {
    await client.connect();
    const store = new RedisIdempotencyStore(client);
    setDefaultIdempotencyStore(store);
    logger.info('Redis idempotency & lock store initialized');
    return store;
  } catch (err) {
    logger.warn(
      { err },
      'Redis unavailable for idempotency store; continuing with in-memory store',
    );
    client.disconnect();
    return defaultIdempotencyStore;
  }
}
