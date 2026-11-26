import crypto from 'node:crypto';
import { TooManyRequestsError } from '../errors/app-error.js';
import { logger } from '../logger/index.js';
import {
  getDefaultRateLimitStore,
  type IRateLimitStore,
} from './rate-limit-store.js';

export interface BruteForceConfig {
  maxFailedAttempts: number;
  attemptWindowMs: number;
  baseLockoutMs: number;
  maxLockoutMs: number;
  streakWindowMs: number;
}

export const DEFAULT_BRUTE_FORCE_CONFIG: BruteForceConfig = {
  maxFailedAttempts: 5,
  attemptWindowMs: 15 * 60 * 1000,
  baseLockoutMs: 15 * 60 * 1000,
  maxLockoutMs: 24 * 60 * 60 * 1000,
  streakWindowMs: 24 * 60 * 60 * 1000,
};

export interface BruteForceFailureResult {
  locked: boolean;
  attempts: number;
  retryAfterSeconds?: number;
}

export interface IBruteForceService {
  assertNotLocked(email: string, ipAddress?: string, now?: number): Promise<void>;
  recordFailure(
    email: string,
    ipAddress?: string,
    now?: number,
  ): Promise<BruteForceFailureResult>;
  recordSuccess(email: string, ipAddress?: string): Promise<void>;
}

function hashIdentifier(value: string): string {
  return crypto.createHash('sha256').update(value.toLowerCase().trim()).digest('hex');
}

function normalizeIp(ipAddress?: string): string {
  if (!ipAddress || !ipAddress.trim()) return 'unknown';
  const trimmed = ipAddress.trim();
  return trimmed.startsWith('::ffff:') ? trimmed.slice(7) : trimmed;
}

/**
 * Credential brute-force protection tracking failed attempts per account email and IP+email
 * with progressive exponential temporary lockouts.
 */
export class BruteForceService implements IBruteForceService {
  private readonly storeProvider: () => IRateLimitStore;
  private readonly policy: BruteForceConfig;

  constructor(
    storeOrProvider: IRateLimitStore | (() => IRateLimitStore) = getDefaultRateLimitStore,
    policy: Partial<BruteForceConfig> = {},
  ) {
    this.storeProvider =
      typeof storeOrProvider === 'function' ? storeOrProvider : () => storeOrProvider;
    this.policy = {
      ...DEFAULT_BRUTE_FORCE_CONFIG,
      ...policy,
    };
  }

  private keys(email: string, ipAddress?: string) {
    const emailHash = hashIdentifier(email);
    const ip = normalizeIp(ipAddress);
    return {
      emailHash,
      ip,
      emailFailKey: `bf:fail:email:${emailHash}`,
      emailLockKey: `bf:lock:email:${emailHash}`,
      emailStreakKey: `bf:streak:email:${emailHash}`,
      ipEmailFailKey: `bf:fail:ip-email:${ip}:${emailHash}`,
      ipEmailLockKey: `bf:lock:ip-email:${ip}:${emailHash}`,
    };
  }

  /**
   * Throws TooManyRequestsError (`ACCOUNT_LOCKED`) when an active lockout applies to email or IP+email.
   */
  public async assertNotLocked(
    email: string,
    ipAddress?: string,
    now: number = Date.now(),
  ): Promise<void> {
    const store = this.storeProvider();
    const k = this.keys(email, ipAddress);

    const [emailLock, ipEmailLock] = await Promise.all([
      store.getLockout(k.emailLockKey, now),
      store.getLockout(k.ipEmailLockKey, now),
    ]);

    const activeLock = emailLock.locked ? emailLock : ipEmailLock.locked ? ipEmailLock : null;
    if (!activeLock || activeLock.lockedUntilMs === null) {
      return;
    }

    throw new TooManyRequestsError(
      'Too many failed login attempts. Account temporarily locked.',
      activeLock.retryAfterSeconds,
      'ACCOUNT_LOCKED',
      {
        lockedUntil: new Date(activeLock.lockedUntilMs).toISOString(),
      },
    );
  }

  /**
   * Records a failed credential attempt and applies progressive lockout once threshold is reached.
   */
  public async recordFailure(
    email: string,
    ipAddress?: string,
    now: number = Date.now(),
  ): Promise<BruteForceFailureResult> {
    const store = this.storeProvider();
    const k = this.keys(email, ipAddress);

    const [emailFailures, ipEmailFailures] = await Promise.all([
      store.incrementCounter(k.emailFailKey, this.policy.attemptWindowMs, now),
      store.incrementCounter(k.ipEmailFailKey, this.policy.attemptWindowMs, now),
    ]);

    const maxCount = Math.max(emailFailures.count, ipEmailFailures.count);
    if (maxCount < this.policy.maxFailedAttempts) {
      return {
        locked: false,
        attempts: maxCount,
      };
    }

    const streak = await store.incrementCounter(k.emailStreakKey, this.policy.streakWindowMs, now);
    const exponent = Math.max(0, streak.count - 1);
    const lockoutMs = Math.min(
      this.policy.maxLockoutMs,
      this.policy.baseLockoutMs * Math.pow(2, exponent),
    );

    const lockTargets: Promise<number>[] = [];
    if (emailFailures.count >= this.policy.maxFailedAttempts) {
      lockTargets.push(store.setLockout(k.emailLockKey, lockoutMs, now));
      lockTargets.push(
        store.resetKey(k.emailFailKey).then(() => 0),
      );
    }
    if (ipEmailFailures.count >= this.policy.maxFailedAttempts) {
      lockTargets.push(store.setLockout(k.ipEmailLockKey, lockoutMs, now));
      lockTargets.push(
        store.resetKey(k.ipEmailFailKey).then(() => 0),
      );
    }

    await Promise.all(lockTargets);

    const retryAfterSeconds = Math.max(1, Math.ceil(lockoutMs / 1000));
    logger.warn(
      {
        emailHash: k.emailHash,
        ipAddress: k.ip,
        attempts: maxCount,
        streak: streak.count,
        retryAfterSeconds,
      },
      'Brute-force threshold exceeded; temporary login lockout applied',
    );

    return {
      locked: true,
      attempts: maxCount,
      retryAfterSeconds,
    };
  }

  /**
   * Clears brute-force counters and active lockouts after a valid login.
   */
  public async recordSuccess(email: string, ipAddress?: string): Promise<void> {
    const store = this.storeProvider();
    const k = this.keys(email, ipAddress);

    await Promise.all([
      store.resetKey(k.emailFailKey),
      store.resetKey(k.emailLockKey),
      store.resetKey(k.emailStreakKey),
      store.resetKey(k.ipEmailFailKey),
      store.resetKey(k.ipEmailLockKey),
    ]);
  }
}

export const bruteForceService = new BruteForceService();
