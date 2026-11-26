import crypto from 'node:crypto';
import { Redis } from 'ioredis';
import { config } from '../config.js';
import { logger } from '../logger/index.js';

export interface RateLimitConsumeResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAtMs: number;
  retryAfterSeconds: number;
}

export interface CounterIncrementResult {
  count: number;
  expiresAtMs: number;
}

export interface LockoutState {
  locked: boolean;
  lockedUntilMs: number | null;
  retryAfterSeconds: number;
}

export interface IRateLimitStore {
  consumeSlidingWindow(
    key: string,
    windowMs: number,
    maxRequests: number,
    now?: number,
  ): Promise<RateLimitConsumeResult>;
  incrementCounter(key: string, windowMs: number, now?: number): Promise<CounterIncrementResult>;
  getLockout(key: string, now?: number): Promise<LockoutState>;
  setLockout(key: string, ttlMs: number, now?: number): Promise<number>;
  resetKey(key: string): Promise<void>;
  clearAll?(): Promise<void>;
}

/**
 * Minimal structural subset of an ioredis client used by RedisRateLimitStore.
 */
export interface RedisClientLike {
  eval(script: string, numkeys: number, ...args: Array<string | number>): Promise<unknown>;
  get(key: string): Promise<string | null>;
  pttl(key: string): Promise<number>;
  psetex(key: string, milliseconds: number, value: string): Promise<unknown>;
  del(...keys: string[]): Promise<number>;
}

const SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window_ms = tonumber(ARGV[2])
local max_requests = tonumber(ARGV[3])
local member = ARGV[4]

redis.call('ZREMRANGEBYSCORE', key, '-inf', now - window_ms)
local count = redis.call('ZCARD', key)

if count >= max_requests then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local oldest_score = now
  if oldest[2] then
    oldest_score = tonumber(oldest[2])
  end
  local reset_at = oldest_score + window_ms
  return {0, count, reset_at}
end

redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, window_ms)
local remaining = max_requests - (count + 1)
local oldest_after = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
local oldest_score = now
if oldest_after[2] then
  oldest_score = tonumber(oldest_after[2])
end
return {1, remaining, oldest_score + window_ms}
`;

const INCREMENT_WINDOW_LUA = `
local key = KEYS[1]
local window_ms = tonumber(ARGV[1])
local current = redis.call('INCR', key)
if current == 1 then
  redis.call('PEXPIRE', key, window_ms)
  return {current, window_ms}
end
local pttl = redis.call('PTTL', key)
if pttl < 0 then
  redis.call('PEXPIRE', key, window_ms)
  pttl = window_ms
end
return {current, pttl}
`;

interface InMemoryCounter {
  count: number;
  expiresAtMs: number;
}

/**
 * Deterministic sliding-window and expiring-counter store backed by process memory.
 * Performs lazy pruning on access so tests leave zero active timers behind.
 */
export class InMemoryRateLimitStore implements IRateLimitStore {
  private readonly windows = new Map<string, number[]>();
  private readonly counters = new Map<string, InMemoryCounter>();
  private readonly lockouts = new Map<string, number>();

  public async consumeSlidingWindow(
    key: string,
    windowMs: number,
    maxRequests: number,
    now: number = Date.now(),
  ): Promise<RateLimitConsumeResult> {
    const windowStart = now - windowMs;
    const existing = (this.windows.get(key) ?? []).filter((ts) => ts > windowStart);

    if (existing.length >= maxRequests) {
      this.windows.set(key, existing);
      const oldest = existing[0] ?? now;
      const resetAtMs = oldest + windowMs;
      const retryAfterSeconds = Math.max(1, Math.ceil((resetAtMs - now) / 1000));
      return {
        allowed: false,
        limit: maxRequests,
        remaining: 0,
        resetAtMs,
        retryAfterSeconds,
      };
    }

    existing.push(now);
    this.windows.set(key, existing);
    const oldest = existing[0] ?? now;
    const resetAtMs = oldest + windowMs;

    return {
      allowed: true,
      limit: maxRequests,
      remaining: Math.max(0, maxRequests - existing.length),
      resetAtMs,
      retryAfterSeconds: 0,
    };
  }

  public async incrementCounter(
    key: string,
    windowMs: number,
    now: number = Date.now(),
  ): Promise<CounterIncrementResult> {
    const current = this.counters.get(key);
    if (!current || current.expiresAtMs <= now) {
      const next: InMemoryCounter = {
        count: 1,
        expiresAtMs: now + windowMs,
      };
      this.counters.set(key, next);
      return next;
    }

    current.count += 1;
    return { ...current };
  }

  public async getLockout(key: string, now: number = Date.now()): Promise<LockoutState> {
    const lockedUntilMs = this.lockouts.get(key);
    if (!lockedUntilMs || lockedUntilMs <= now) {
      if (lockedUntilMs !== undefined) {
        this.lockouts.delete(key);
      }
      return {
        locked: false,
        lockedUntilMs: null,
        retryAfterSeconds: 0,
      };
    }

    return {
      locked: true,
      lockedUntilMs,
      retryAfterSeconds: Math.max(1, Math.ceil((lockedUntilMs - now) / 1000)),
    };
  }

  public async setLockout(
    key: string,
    ttlMs: number,
    now: number = Date.now(),
  ): Promise<number> {
    const lockedUntilMs = now + ttlMs;
    this.lockouts.set(key, lockedUntilMs);
    return lockedUntilMs;
  }

  public async resetKey(key: string): Promise<void> {
    this.windows.delete(key);
    this.counters.delete(key);
    this.lockouts.delete(key);
  }

  public async clearAll(): Promise<void> {
    this.windows.clear();
    this.counters.clear();
    this.lockouts.clear();
  }
}

/**
 * Atomic Redis-backed sliding-window rate limiter & brute-force store using Lua scripts.
 */
export class RedisRateLimitStore implements IRateLimitStore {
  private readonly redis: RedisClientLike;

  constructor(redis: RedisClientLike) {
    this.redis = redis;
  }

  public async consumeSlidingWindow(
    key: string,
    windowMs: number,
    maxRequests: number,
    now: number = Date.now(),
  ): Promise<RateLimitConsumeResult> {
    const member = `${now}:${crypto.randomUUID()}`;
    const raw = (await this.redis.eval(
      SLIDING_WINDOW_LUA,
      1,
      key,
      now,
      windowMs,
      maxRequests,
      member,
    )) as [number, number, number];

    const allowed = Number(raw[0]) === 1;
    const secondVal = Number(raw[1]);
    const resetAtMs = Number(raw[2]);

    if (!allowed) {
      const retryAfterSeconds = Math.max(1, Math.ceil((resetAtMs - now) / 1000));
      return {
        allowed: false,
        limit: maxRequests,
        remaining: 0,
        resetAtMs,
        retryAfterSeconds,
      };
    }

    return {
      allowed: true,
      limit: maxRequests,
      remaining: Math.max(0, secondVal),
      resetAtMs,
      retryAfterSeconds: 0,
    };
  }

  public async incrementCounter(
    key: string,
    windowMs: number,
    now: number = Date.now(),
  ): Promise<CounterIncrementResult> {
    const raw = (await this.redis.eval(INCREMENT_WINDOW_LUA, 1, key, windowMs)) as [number, number];
    return {
      count: Number(raw[0]),
      expiresAtMs: now + Math.max(1, Number(raw[1])),
    };
  }

  public async getLockout(key: string, now: number = Date.now()): Promise<LockoutState> {
    const pttl = await this.redis.pttl(key);
    if (pttl <= 0) {
      return {
        locked: false,
        lockedUntilMs: null,
        retryAfterSeconds: 0,
      };
    }

    return {
      locked: true,
      lockedUntilMs: now + pttl,
      retryAfterSeconds: Math.max(1, Math.ceil(pttl / 1000)),
    };
  }

  public async setLockout(
    key: string,
    ttlMs: number,
    now: number = Date.now(),
  ): Promise<number> {
    const lockedUntilMs = now + ttlMs;
    await this.redis.psetex(key, ttlMs, String(lockedUntilMs));
    return lockedUntilMs;
  }

  public async resetKey(key: string): Promise<void> {
    await this.redis.del(key);
  }
}

export const inMemoryRateLimitStore = new InMemoryRateLimitStore();
let defaultRateLimitStore: IRateLimitStore = inMemoryRateLimitStore;

export function getDefaultRateLimitStore(): IRateLimitStore {
  return defaultRateLimitStore;
}

export function setDefaultRateLimitStore(store: IRateLimitStore): void {
  defaultRateLimitStore = store;
}

/**
 * Lazily connects Redis for production rate-limiting; keeps process alive with in-memory fallback on error.
 */
export async function initializeRedisRateLimitStore(
  redisUrl: string = config.REDIS_URL,
): Promise<IRateLimitStore> {
  if (config.NODE_ENV === 'test') {
    return defaultRateLimitStore;
  }

  const client = new Redis(redisUrl, {
    lazyConnect: true,
    maxRetriesPerRequest: 2,
    enableReadyCheck: true,
  });

  client.on('error', (err: Error) => {
    logger.warn({ err }, 'Redis rate-limit store connection error');
  });

  try {
    await client.connect();
    const store = new RedisRateLimitStore(client);
    setDefaultRateLimitStore(store);
    logger.info('Redis sliding-window rate limit store initialized');
    return store;
  } catch (err) {
    logger.warn(
      { err },
      'Redis unavailable for rate limiting; continuing with in-memory rate limit store',
    );
    client.disconnect();
    return defaultRateLimitStore;
  }
}
