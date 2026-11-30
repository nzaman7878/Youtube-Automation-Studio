import { Redis } from 'ioredis';
import { config } from '../config.js';
import { logger } from '../logger/index.js';
import { type RedisClientLike } from './rate-limit-store.js';

const QUOTA_KEY_TTL_SECONDS = 48 * 60 * 60; // 48 hours

export interface QuotaConsumeParams {
  workspaceId: string;
  datePst: string;
  cost: number;
  maxAllowedUnits: number;
  channelId?: string;
}

export interface QuotaConsumeOutcome {
  allowed: boolean;
  usedUnits: number;
  channelUsedUnits: number;
}

export interface IQuotaStore {
  tryConsume(params: QuotaConsumeParams): Promise<QuotaConsumeOutcome>;
  getUsage(workspaceId: string, datePst: string, channelId?: string): Promise<{
    usedUnits: number;
    channelUsedUnits: number;
  }>;
  markCircuitBreakerLogged(workspaceId: string, datePst: string): Promise<boolean>;
}

const ATOMIC_CONSUME_LUA = `
local ws_key = KEYS[1]
local ch_key = KEYS[2]
local cost = tonumber(ARGV[1])
local max_allowed = tonumber(ARGV[2])
local ttl_sec = tonumber(ARGV[3])
local has_channel = tonumber(ARGV[4])

local current = tonumber(redis.call('GET', ws_key) or '0')
if current + cost > max_allowed then
  local ch_curr = 0
  if has_channel == 1 then
    ch_curr = tonumber(redis.call('GET', ch_key) or '0')
  end
  return {0, current, ch_curr}
end

local next_ws = redis.call('INCRBY', ws_key, cost)
redis.call('EXPIRE', ws_key, ttl_sec)
local next_ch = 0
if has_channel == 1 then
  next_ch = redis.call('INCRBY', ch_key, cost)
  redis.call('EXPIRE', ch_key, ttl_sec)
end
return {1, next_ws, next_ch}
`;

/**
 * Deterministic in-process quota ledger with atomic check-and-deduct semantics for unit tests and single-node dev.
 */
export class InMemoryQuotaStore implements IQuotaStore {
  private readonly workspaceTotals = new Map<string, number>();
  private readonly channelTotals = new Map<string, number>();
  private readonly cbLogged = new Set<string>();

  public async tryConsume(params: QuotaConsumeParams): Promise<QuotaConsumeOutcome> {
    const wsKey = `${params.workspaceId}:${params.datePst}`;
    const chKey = params.channelId ? `${params.channelId}:${params.datePst}` : null;
    const currentWs = this.workspaceTotals.get(wsKey) ?? 0;
    const currentCh = chKey ? (this.channelTotals.get(chKey) ?? 0) : 0;

    if (currentWs + params.cost > params.maxAllowedUnits) {
      return {
        allowed: false,
        usedUnits: currentWs,
        channelUsedUnits: currentCh,
      };
    }

    const nextWs = currentWs + params.cost;
    this.workspaceTotals.set(wsKey, nextWs);

    let nextCh = currentCh;
    if (chKey) {
      nextCh = currentCh + params.cost;
      this.channelTotals.set(chKey, nextCh);
    }

    return {
      allowed: true,
      usedUnits: nextWs,
      channelUsedUnits: nextCh,
    };
  }

  public async getUsage(
    workspaceId: string,
    datePst: string,
    channelId?: string,
  ): Promise<{ usedUnits: number; channelUsedUnits: number }> {
    return {
      usedUnits: this.workspaceTotals.get(`${workspaceId}:${datePst}`) ?? 0,
      channelUsedUnits: channelId ? (this.channelTotals.get(`${channelId}:${datePst}`) ?? 0) : 0,
    };
  }

  public async markCircuitBreakerLogged(workspaceId: string, datePst: string): Promise<boolean> {
    const key = `${workspaceId}:${datePst}`;
    if (this.cbLogged.has(key)) {
      return false;
    }
    this.cbLogged.add(key);
    return true;
  }

  public reset(): void {
    this.workspaceTotals.clear();
    this.channelTotals.clear();
    this.cbLogged.clear();
  }
}

export interface RedisQuotaClientLike extends Pick<RedisClientLike, 'eval' | 'get'> {
  set?(key: string, value: string, expiryMode: 'EX', time: number, setMode: 'NX'): Promise<unknown>;
}

/**
 * Atomic Redis Lua quota ledger shared across all API & Worker instances.
 */
export class RedisQuotaStore implements IQuotaStore {
  private readonly redis: RedisQuotaClientLike;

  constructor(redis: RedisQuotaClientLike) {
    this.redis = redis;
  }

  private keys(workspaceId: string, datePst: string, channelId?: string) {
    return {
      wsKey: `yt:quota:ws:${workspaceId}:${datePst}`,
      chKey: `yt:quota:ch:${channelId ?? 'none'}:${datePst}`,
      cbKey: `yt:quota:cb:${workspaceId}:${datePst}`,
    };
  }

  public async tryConsume(params: QuotaConsumeParams): Promise<QuotaConsumeOutcome> {
    const k = this.keys(params.workspaceId, params.datePst, params.channelId);
    const hasChannel = params.channelId ? 1 : 0;
    const raw = (await this.redis.eval(
      ATOMIC_CONSUME_LUA,
      2,
      k.wsKey,
      k.chKey,
      params.cost,
      params.maxAllowedUnits,
      QUOTA_KEY_TTL_SECONDS,
      hasChannel,
    )) as [number, number, number];

    return {
      allowed: Number(raw[0]) === 1,
      usedUnits: Number(raw[1]),
      channelUsedUnits: Number(raw[2]),
    };
  }

  public async getUsage(
    workspaceId: string,
    datePst: string,
    channelId?: string,
  ): Promise<{ usedUnits: number; channelUsedUnits: number }> {
    const k = this.keys(workspaceId, datePst, channelId);
    const [wsRaw, chRaw] = await Promise.all([
      this.redis.get(k.wsKey),
      channelId ? this.redis.get(k.chKey) : Promise.resolve(null),
    ]);
    return {
      usedUnits: Number(wsRaw ?? 0) || 0,
      channelUsedUnits: Number(chRaw ?? 0) || 0,
    };
  }

  public async markCircuitBreakerLogged(workspaceId: string, datePst: string): Promise<boolean> {
    const k = this.keys(workspaceId, datePst);
    if (!this.redis.set) {
      return true;
    }
    const res = await this.redis.set(k.cbKey, '1', 'EX', QUOTA_KEY_TTL_SECONDS, 'NX');
    return res === 'OK';
  }
}

export const inMemoryQuotaStore = new InMemoryQuotaStore();
let defaultQuotaStore: IQuotaStore = inMemoryQuotaStore;

export function getDefaultQuotaStore(): IQuotaStore {
  return defaultQuotaStore;
}

export function setDefaultQuotaStore(store: IQuotaStore): void {
  defaultQuotaStore = store;
}

export async function initializeRedisQuotaStore(
  redisUrl: string = config.REDIS_URL,
): Promise<IQuotaStore> {
  if (config.NODE_ENV === 'test') {
    return defaultQuotaStore;
  }

  const client = new Redis(redisUrl, {
    lazyConnect: true,
    maxRetriesPerRequest: 2,
    enableReadyCheck: true,
  });

  client.on('error', (err: Error) => {
    logger.warn({ err }, 'Redis quota store connection error');
  });

  try {
    await client.connect();
    const store = new RedisQuotaStore(client);
    setDefaultQuotaStore(store);
    logger.info('Redis workspace quota store initialized');
    return store;
  } catch (err) {
    logger.warn({ err }, 'Redis unavailable for quota tracker; continuing with in-memory store');
    client.disconnect();
    return defaultQuotaStore;
  }
}
