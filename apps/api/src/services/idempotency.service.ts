import crypto from 'node:crypto';
import { canonicalizeForHash } from '@yt-studio/shared';
import { ConflictError } from '../errors/app-error.js';
import {
  DEFAULT_IDEMPOTENCY_TTL_SECONDS,
  DEFAULT_LOCK_TTL_SECONDS,
  getDefaultIdempotencyStore,
  type IIdempotencyStore,
} from './idempotency-store.js';

interface StoredIdempotencyRecord<T = unknown> {
  status: 'IN_PROGRESS' | 'COMPLETED';
  payloadHash: string;
  response?: T;
  createdAt: string;
  completedAt?: string;
}

export interface ExecuteIdempotentOptions {
  workspaceId: string;
  idempotencyKey: string;
  payload: unknown;
  ttlSeconds?: number;
  lockTtlSeconds?: number;
}

export interface ExecuteIdempotentResult<T> {
  deduplicated: boolean;
  result: T;
  payloadHash: string;
}

export interface AcquiredDistributedLock {
  key: string;
  token: string;
  release: () => Promise<boolean>;
}

/**
 * Computes a stable SHA-256 hex digest over sorted-key canonical JSON.
 */
export function computePayloadFingerprint(payload: unknown): string {
  const canonical = canonicalizeForHash(payload ?? {});
  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
}

export class IdempotencyService {
  private readonly storeProvider: () => IIdempotencyStore;

  constructor(storeOrProvider?: IIdempotencyStore | (() => IIdempotencyStore)) {
    if (typeof storeOrProvider === 'function') {
      this.storeProvider = storeOrProvider;
    } else if (storeOrProvider) {
      this.storeProvider = () => storeOrProvider;
    } else {
      this.storeProvider = getDefaultIdempotencyStore;
    }
  }

  private buildRecordKey(workspaceId: string, idempotencyKey: string): string {
    return `idem:${workspaceId}:${idempotencyKey}`;
  }

  private buildLockKey(scopeKey: string): string {
    return `lock:${scopeKey}`;
  }

  public async tryAcquireLock(
    scopeKey: string,
    ttlSeconds: number = DEFAULT_LOCK_TTL_SECONDS,
  ): Promise<AcquiredDistributedLock | null> {
    const store = this.storeProvider();
    const key = this.buildLockKey(scopeKey);
    const token = crypto.randomUUID();
    const acquired = await store.acquireLock(key, token, ttlSeconds);
    if (!acquired) {
      return null;
    }

    return {
      key,
      token,
      release: () => store.releaseLock(key, token),
    };
  }

  public async executeOnce<T>(
    options: ExecuteIdempotentOptions,
    fn: () => Promise<T>,
  ): Promise<ExecuteIdempotentResult<T>> {
    const store = this.storeProvider();
    const recordKey = this.buildRecordKey(options.workspaceId, options.idempotencyKey);
    const lockKey = this.buildLockKey(`${options.workspaceId}:${options.idempotencyKey}`);
    const payloadHash = computePayloadFingerprint(options.payload);
    const ttlSeconds = options.ttlSeconds ?? DEFAULT_IDEMPOTENCY_TTL_SECONDS;
    const lockTtlSeconds = options.lockTtlSeconds ?? DEFAULT_LOCK_TTL_SECONDS;

    const existingRaw = await store.getRecord(recordKey);
    if (existingRaw) {
      const existing = JSON.parse(existingRaw) as StoredIdempotencyRecord<T>;
      if (existing.payloadHash !== payloadHash) {
        throw new ConflictError(
          `Idempotency key '${options.idempotencyKey}' was already used with a different payload`,
        );
      }
      if (existing.status === 'COMPLETED' && existing.response !== undefined) {
        return {
          deduplicated: true,
          result: existing.response,
          payloadHash,
        };
      }
      throw new ConflictError(
        `Operation with idempotency key '${options.idempotencyKey}' is currently in progress`,
      );
    }

    const token = crypto.randomUUID();
    const acquired = await store.acquireLock(lockKey, token, lockTtlSeconds);
    if (!acquired) {
      throw new ConflictError(
        `Concurrent duplicate request blocked for idempotency key '${options.idempotencyKey}'`,
      );
    }

    try {
      // Double-check after acquiring lock in case another worker finished just prior
      const recheckRaw = await store.getRecord(recordKey);
      if (recheckRaw) {
        const recheck = JSON.parse(recheckRaw) as StoredIdempotencyRecord<T>;
        if (recheck.payloadHash !== payloadHash) {
          throw new ConflictError(
            `Idempotency key '${options.idempotencyKey}' was already used with a different payload`,
          );
        }
        if (recheck.status === 'COMPLETED' && recheck.response !== undefined) {
          return {
            deduplicated: true,
            result: recheck.response,
            payloadHash,
          };
        }
      }

      const inProgressRecord: StoredIdempotencyRecord<T> = {
        status: 'IN_PROGRESS',
        payloadHash,
        createdAt: new Date().toISOString(),
      };
      await store.setRecord(recordKey, JSON.stringify(inProgressRecord), lockTtlSeconds);

      const response = await fn();

      const completedRecord: StoredIdempotencyRecord<T> = {
        status: 'COMPLETED',
        payloadHash,
        response,
        createdAt: inProgressRecord.createdAt,
        completedAt: new Date().toISOString(),
      };
      await store.setRecord(recordKey, JSON.stringify(completedRecord), ttlSeconds);

      return {
        deduplicated: false,
        result: response,
        payloadHash,
      };
    } catch (err) {
      // Allow clean retry on execution failure (unless failure came from payload mismatch above)
      const currentRaw = await store.getRecord(recordKey);
      if (currentRaw) {
        const parsed = JSON.parse(currentRaw) as StoredIdempotencyRecord<T>;
        if (parsed.status === 'IN_PROGRESS' && parsed.payloadHash === payloadHash) {
          await store.deleteRecord(recordKey);
        }
      }
      throw err;
    } finally {
      await store.releaseLock(lockKey, token);
    }
  }
}

export const idempotencyService = new IdempotencyService();
