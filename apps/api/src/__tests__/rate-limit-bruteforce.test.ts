import { describe, it, expect, beforeEach } from 'vitest';
import express from 'express';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { UserRole, UserStatus } from '@yt-studio/shared';
import { createApp } from '../app.js';
import {
  InMemoryRateLimitStore,
  RedisRateLimitStore,
  type RedisClientLike,
} from '../services/rate-limit-store.js';
import { BruteForceService } from '../services/brute-force.service.js';
import { createRateLimitMiddleware } from '../middlewares/rate-limit.middleware.js';
import { errorMiddleware } from '../middlewares/error.middleware.js';
import { requestIdMiddleware } from '../middlewares/request-id.middleware.js';
import { AuthService } from '../services/auth.service.js';
import { AuthController } from '../controllers/auth.controller.js';
import { createAuthRouter } from '../routes/auth.routes.js';
import { UserModel, type IUserDocument } from '../models/user.model.js';
import { RefreshTokenModel, type IRefreshTokenDocument } from '../models/refresh-token.model.js';
import { AuthTokenModel, type AuthTokenType, type IAuthTokenDocument } from '../models/auth-token.model.js';
import { type CreateUserRecord, type IUserRepository } from '../repositories/user.repository.js';
import {
  type CreateRefreshTokenRecord,
  type IRefreshTokenRepository,
} from '../repositories/refresh-token.repository.js';
import {
  type CreateAuthTokenRecord,
  type IAuthTokenRepository,
} from '../repositories/auth-token.repository.js';
import { type IMailerService } from '../services/mailer.service.js';
import { hashPassword } from '../utils/password.js';

class InMemoryUserRepository implements IUserRepository {
  public users: IUserDocument[] = [];

  public async findById(id: string): Promise<IUserDocument | null> {
    return this.users.find((u) => String(u._id) === id && !u.isDeleted) ?? null;
  }

  public async findByEmail(email: string): Promise<IUserDocument | null> {
    const normalized = email.toLowerCase().trim();
    return this.users.find((u) => u.email === normalized && !u.isDeleted) ?? null;
  }

  public async existsByEmail(email: string): Promise<boolean> {
    const normalized = email.toLowerCase().trim();
    return this.users.some((u) => u.email === normalized && !u.isDeleted);
  }

  public async createUser(data: CreateUserRecord): Promise<IUserDocument> {
    const doc = new UserModel({
      ...data,
      email: data.email.toLowerCase().trim(),
      name: data.name.trim(),
    });
    this.users.push(doc);
    return doc;
  }

  public async updateLastLogin(id: string): Promise<void> {
    const user = await this.findById(id);
    if (user) user.lastLoginAt = new Date();
  }

  public async markEmailVerified(id: string): Promise<IUserDocument | null> {
    const user = await this.findById(id);
    if (!user) return null;
    user.emailVerified = true;
    user.status = UserStatus.ACTIVE;
    return user;
  }

  public async updatePasswordHash(id: string, passwordHash: string): Promise<void> {
    const user = await this.findById(id);
    if (user) user.passwordHash = passwordHash;
  }
}

class InMemoryRefreshTokenRepository implements IRefreshTokenRepository {
  public tokens: IRefreshTokenDocument[] = [];

  public async createToken(data: CreateRefreshTokenRecord): Promise<IRefreshTokenDocument> {
    const doc = new RefreshTokenModel(data);
    this.tokens.push(doc);
    return doc;
  }

  public async findByTokenHash(tokenHash: string): Promise<IRefreshTokenDocument | null> {
    return this.tokens.find((t) => t.tokenHash === tokenHash) ?? null;
  }

  public async markRotated(tokenHash: string, replacedByTokenHash: string): Promise<void> {
    const token = this.tokens.find((t) => t.tokenHash === tokenHash);
    if (token) {
      token.revokedAt = new Date();
      token.replacedByTokenHash = replacedByTokenHash;
    }
  }

  public async revokeFamily(familyId: string): Promise<void> {
    for (const t of this.tokens) {
      if (t.familyId === familyId && t.revokedAt === null) {
        t.revokedAt = new Date();
      }
    }
  }

  public async revokeAllForUser(userId: string): Promise<void> {
    for (const t of this.tokens) {
      if (t.userId === userId && t.revokedAt === null) {
        t.revokedAt = new Date();
      }
    }
  }
}

class NoopAuthTokenRepository implements IAuthTokenRepository {
  public async createToken(data: CreateAuthTokenRecord): Promise<IAuthTokenDocument> {
    return new AuthTokenModel(data);
  }
  public async findValidToken(_hash: string, _type: AuthTokenType): Promise<IAuthTokenDocument | null> {
    return null;
  }
  public async markUsed(_hash: string): Promise<void> {}
  public async invalidateExisting(_userId: string, _type: AuthTokenType): Promise<void> {}
}

const noopMailer: IMailerService = {
  sendVerificationEmail: async () => {},
  sendPasswordResetEmail: async () => {},
};

class MockRedisClient implements RedisClientLike {
  private readonly backing = new InMemoryRateLimitStore();

  public async eval(
    script: string,
    _numkeys: number,
    ...args: Array<string | number>
  ): Promise<unknown> {
    const key = String(args[0]);
    if (script.includes('ZREMRANGEBYSCORE')) {
      const now = Number(args[1]);
      const windowMs = Number(args[2]);
      const maxRequests = Number(args[3]);
      const res = await this.backing.consumeSlidingWindow(key, windowMs, maxRequests, now);
      return [res.allowed ? 1 : 0, res.allowed ? res.remaining : maxRequests, res.resetAtMs];
    }

    const windowMs = Number(args[1]);
    const inc = await this.backing.incrementCounter(key, windowMs, Date.now());
    return [inc.count, Math.max(1, inc.expiresAtMs - Date.now())];
  }

  public async get(_key: string): Promise<string | null> {
    return null;
  }

  public async pttl(key: string): Promise<number> {
    const lockout = await this.backing.getLockout(key, Date.now());
    if (!lockout.locked || lockout.lockedUntilMs === null) return -2;
    return Math.max(1, lockout.lockedUntilMs - Date.now());
  }

  public async psetex(key: string, milliseconds: number, _value: string): Promise<unknown> {
    await this.backing.setLockout(key, milliseconds, Date.now());
    return 'OK';
  }

  public async del(...keys: string[]): Promise<number> {
    for (const key of keys) {
      await this.backing.resetKey(key);
    }
    return keys.length;
  }
}

describe('Phase 22: Rate Limiting & Brute-Force Protection', () => {
  let store: InMemoryRateLimitStore;

  beforeEach(() => {
    store = new InMemoryRateLimitStore();
  });

  it('enforces sliding-window HTTP rate limits, sets RFC headers, and recovers after window expiry', async () => {
    const testApp = express();
    testApp.use(requestIdMiddleware);
    testApp.get(
      '/limited',
      createRateLimitMiddleware({
        windowMs: 60_000,
        max: 2,
        keyPrefix: 'rl:test',
        store,
      }),
      (_req, res) => {
        res.status(200).json({ success: true });
      },
    );
    testApp.use(errorMiddleware);

    const first = await request(testApp).get('/limited');
    expect(first.status).toBe(200);
    expect(first.headers['ratelimit-limit']).toBe('2');
    expect(first.headers['ratelimit-remaining']).toBe('1');
    expect(first.headers['ratelimit-reset']).toBeDefined();

    const second = await request(testApp).get('/limited');
    expect(second.status).toBe(200);
    expect(second.headers['ratelimit-remaining']).toBe('0');

    const blocked = await request(testApp).get('/limited');
    expect(blocked.status).toBe(429);
    expect(blocked.body.success).toBe(false);
    expect(blocked.body.error.code).toBe('RATE_LIMIT_EXCEEDED');
    expect(blocked.headers['retry-after']).toBeDefined();
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThanOrEqual(1);

    // Direct sliding window recovery check across timestamps
    const t0 = 1_700_000_000_000;
    const key = 'rl:slide-unit';
    expect((await store.consumeSlidingWindow(key, 1_000, 2, t0)).allowed).toBe(true);
    expect((await store.consumeSlidingWindow(key, 1_000, 2, t0 + 200)).allowed).toBe(true);
    expect((await store.consumeSlidingWindow(key, 1_000, 2, t0 + 500)).allowed).toBe(false);
    // Once t0 slides out of the 1,000ms window, another request succeeds
    expect((await store.consumeSlidingWindow(key, 1_000, 2, t0 + 1_001)).allowed).toBe(true);
  });

  it('exempts /api/v1/health from createApp global API rate limit while blocking API bursts', async () => {
    const appWithLowLimit = createApp({ rateLimitStore: store, globalRateLimitMax: 2 });

    expect((await request(appWithLowLimit).get('/api/v1/test/app-error')).status).toBe(400);
    expect((await request(appWithLowLimit).get('/api/v1/test/app-error')).status).toBe(400);

    const blockedApi = await request(appWithLowLimit).get('/api/v1/test/app-error');
    expect(blockedApi.status).toBe(429);
    expect(blockedApi.body.error.code).toBe('RATE_LIMIT_EXCEEDED');

    const healthRes = await request(appWithLowLimit).get('/api/v1/health');
    expect(healthRes.status).toBe(200);
    expect(healthRes.body.data.status).toBe('healthy');
  });

  it('supports atomic sliding-window & lockout semantics via RedisRateLimitStore', async () => {
    const redisStore = new RedisRateLimitStore(new MockRedisClient());
    const now = Date.now();

    const r1 = await redisStore.consumeSlidingWindow('rl:redis:k1', 10_000, 1, now);
    const r2 = await redisStore.consumeSlidingWindow('rl:redis:k1', 10_000, 1, now + 10);
    expect(r1.allowed).toBe(true);
    expect(r1.remaining).toBe(0);
    expect(r2.allowed).toBe(false);
    expect(r2.retryAfterSeconds).toBeGreaterThanOrEqual(1);

    await redisStore.setLockout('bf:redis:u1', 5_000, now);
    const lock = await redisStore.getLockout('bf:redis:u1', now);
    expect(lock.locked).toBe(true);
    expect(lock.retryAfterSeconds).toBeGreaterThanOrEqual(1);

    await redisStore.resetKey('bf:redis:u1');
    const afterReset = await redisStore.getLockout('bf:redis:u1', now);
    expect(afterReset.locked).toBe(false);
  });

  it('locks login after repeated failed attempts, blocks even valid passwords while locked, and escalates lockouts', async () => {
    const userRepo = new InMemoryUserRepository();
    const tokenRepo = new InMemoryRefreshTokenRepository();
    const bruteForce = new BruteForceService(store, {
      maxFailedAttempts: 5,
      attemptWindowMs: 15 * 60 * 1000,
      baseLockoutMs: 60_000,
      maxLockoutMs: 10 * 60_000,
    });
    const authService = new AuthService(
      userRepo,
      tokenRepo,
      new NoopAuthTokenRepository(),
      noopMailer,
      bruteForce,
    );

    const password = 'ValidStrongPassword123!';
    await userRepo.createUser({
      email: 'target@ytstudio.dev',
      name: 'Target User',
      passwordHash: await hashPassword(password),
      role: UserRole.OWNER,
      status: UserStatus.ACTIVE,
      emailVerified: true,
      profile: { timezone: 'UTC' },
    });

    const app = express();
    app.use(express.json());
    app.use(cookieParser());
    app.use(requestIdMiddleware);
    app.use(
      '/api/v1/auth',
      createAuthRouter(new AuthController(authService), {
        store,
        loginLimiter: createRateLimitMiddleware({
          windowMs: 60_000,
          max: 50,
          keyPrefix: 'rl:auth:login-bf-test',
          store,
        }),
      }),
    );
    app.use(errorMiddleware);

    // 5 failed attempts return 401 and trigger account lockout on the 5th failure
    for (let i = 0; i < 5; i += 1) {
      const failRes = await request(app).post('/api/v1/auth/login').send({
        email: 'target@ytstudio.dev',
        password: 'WrongPassword999!',
      });
      expect(failRes.status).toBe(401);
    }

    // Subsequent login attempt is blocked with 429 ACCOUNT_LOCKED even with the right password
    const lockedRes = await request(app).post('/api/v1/auth/login').send({
      email: 'target@ytstudio.dev',
      password,
    });
    expect(lockedRes.status).toBe(429);
    expect(lockedRes.body.error.code).toBe('ACCOUNT_LOCKED');
    expect(lockedRes.headers['retry-after']).toBeDefined();

    // Verify exponential escalation directly on second streak & clearing on recordSuccess
    const t0 = 2_000_000_000_000;
    const bfEscalation = new BruteForceService(new InMemoryRateLimitStore(), {
      maxFailedAttempts: 2,
      attemptWindowMs: 60_000,
      baseLockoutMs: 10_000,
      maxLockoutMs: 60_000,
    });

    await bfEscalation.recordFailure('victim@ytstudio.dev', '10.0.0.1', t0);
    const firstLock = await bfEscalation.recordFailure('victim@ytstudio.dev', '10.0.0.1', t0 + 100);
    expect(firstLock.locked).toBe(true);
    expect(firstLock.retryAfterSeconds).toBe(10);

    // After first lockout expires (t0 + 11s), second streak locks for 20s (2x)
    await bfEscalation.recordFailure('victim@ytstudio.dev', '10.0.0.1', t0 + 11_000);
    const secondLock = await bfEscalation.recordFailure(
      'victim@ytstudio.dev',
      '10.0.0.1',
      t0 + 11_100,
    );
    expect(secondLock.locked).toBe(true);
    expect(secondLock.retryAfterSeconds).toBe(20);

    // Successful login resets counters & lockouts completely
    await bfEscalation.recordSuccess('victim@ytstudio.dev', '10.0.0.1');
    await expect(
      bfEscalation.assertNotLocked('victim@ytstudio.dev', '10.0.0.1', t0 + 11_200),
    ).resolves.toBeUndefined();
  });
});
