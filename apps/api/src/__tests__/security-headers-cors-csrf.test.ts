import { describe, it, expect } from 'vitest';
import express from 'express';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { UserRole, UserStatus } from '@yt-studio/shared';
import { createApp } from '../app.js';
import { parseAllowedOrigins } from '../middlewares/security.middleware.js';
import {
  CSRF_COOKIE_NAME,
  createCsrfProtection,
} from '../middlewares/csrf.middleware.js';
import { requestIdMiddleware } from '../middlewares/request-id.middleware.js';
import { errorMiddleware } from '../middlewares/error.middleware.js';
import { AuthService } from '../services/auth.service.js';
import { AuthController, REFRESH_COOKIE_NAME } from '../controllers/auth.controller.js';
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
import { BruteForceService } from '../services/brute-force.service.js';
import { InMemoryRateLimitStore } from '../services/rate-limit-store.js';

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
    return (await this.findByEmail(email)) !== null;
  }
  public async createUser(data: CreateUserRecord): Promise<IUserDocument> {
    const doc = new UserModel(data);
    this.users.push(doc);
    return doc;
  }
  public async updateLastLogin(): Promise<void> {}
  public async markEmailVerified(): Promise<IUserDocument | null> {
    return null;
  }
  public async updatePasswordHash(): Promise<void> {}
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
      if (t.familyId === familyId && t.revokedAt === null) t.revokedAt = new Date();
    }
  }
  public async revokeAllForUser(userId: string): Promise<void> {
    for (const t of this.tokens) {
      if (t.userId === userId && t.revokedAt === null) t.revokedAt = new Date();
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
  public async markUsed(): Promise<void> {}
  public async invalidateExisting(): Promise<void> {}
}

const noopMailer: IMailerService = {
  sendVerificationEmail: async () => {},
  sendPasswordResetEmail: async () => {},
};

function extractCookie(setCookie: string | string[] | undefined, name: string): string | undefined {
  if (!setCookie) return undefined;
  const list = Array.isArray(setCookie) ? setCookie : [setCookie];
  for (const item of list) {
    const prefix = `${name}=`;
    if (item.startsWith(prefix)) {
      return item.slice(prefix.length).split(';')[0];
    }
  }
  return undefined;
}

describe('Phase 23: Security Headers, Multi-Origin CORS & Double-Submit CSRF Strategy', () => {
  it('sets hardened security headers and disables X-Powered-By', async () => {
    const app = createApp();
    const res = await request(app).get('/api/v1/health');

    expect(res.status).toBe(200);
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['cross-origin-opener-policy']).toBe('same-origin');
    expect(res.headers['cross-origin-resource-policy']).toBe('same-site');
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
    expect(res.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(res.headers['permissions-policy']).toContain('camera=()');
  });

  it('enforces multi-origin CORS allowlist, exposes security headers, and rejects unauthorized origins with 403', async () => {
    expect(
      parseAllowedOrigins('http://localhost:3000/, https://studio.yt.dev, *'),
    ).toEqual(['http://localhost:3000', 'https://studio.yt.dev']);

    const app = createApp({
      allowedOrigins: ['http://localhost:3000', 'https://studio.yt.dev'],
    });

    // Preflight from allowed secondary origin including X-Workspace-Id & X-CSRF-Token
    const preflightAllowed = await request(app)
      .options('/api/v1/workspaces')
      .set('Origin', 'https://studio.yt.dev')
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'Content-Type, Authorization, X-Workspace-Id, X-CSRF-Token');

    expect(preflightAllowed.status).toBe(204);
    expect(preflightAllowed.headers['access-control-allow-origin']).toBe('https://studio.yt.dev');
    expect(preflightAllowed.headers['access-control-allow-credentials']).toBe('true');

    // Request from untrusted origin fails with structured 403 CORS_ORIGIN_FORBIDDEN
    const disallowed = await request(app)
      .get('/api/v1/health')
      .set('Origin', 'https://evil-attacker.example');

    expect(disallowed.status).toBe(403);
    expect(disallowed.body.success).toBe(false);
    expect(disallowed.body.error.code).toBe('CORS_ORIGIN_FORBIDDEN');
    expect(disallowed.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('issues CSRF tokens on /auth/csrf-token and /auth/login, enforces no-store cache headers, and blocks mismatched cookie CSRF attacks', async () => {
    const store = new InMemoryRateLimitStore();
    const userRepo = new InMemoryUserRepository();
    const tokenRepo = new InMemoryRefreshTokenRepository();
    const authService = new AuthService(
      userRepo,
      tokenRepo,
      new NoopAuthTokenRepository(),
      noopMailer,
      new BruteForceService(store),
    );

    await userRepo.createUser({
      email: 'csrf@ytstudio.dev',
      name: 'CSRF Owner',
      passwordHash: await hashPassword('StrongPassword123!'),
      role: UserRole.OWNER,
      status: UserStatus.ACTIVE,
      emailVerified: true,
      profile: { timezone: 'UTC' },
    });

    const testApp = express();
    testApp.use(express.json());
    testApp.use(cookieParser());
    testApp.use(requestIdMiddleware);
    testApp.use('/api/v1/auth', createAuthRouter(new AuthController(authService), { store }));
    testApp.post('/api/v1/cookie-protected', createCsrfProtection(), (_req, res) => {
      res.status(200).json({ ok: true });
    });
    testApp.use(errorMiddleware);

    // 1. Standalone CSRF token bootstrap endpoint
    const csrfInit = await request(testApp).get('/api/v1/auth/csrf-token');
    expect(csrfInit.status).toBe(200);
    expect(csrfInit.headers['cache-control']).toContain('no-store');
    expect(csrfInit.body.data.csrfToken).toHaveLength(64);
    expect(extractCookie(csrfInit.headers['set-cookie'], CSRF_COOKIE_NAME)).toBe(
      csrfInit.body.data.csrfToken,
    );

    // 2. Login returns csrfToken alongside refresh cookie
    const loginRes = await request(testApp).post('/api/v1/auth/login').send({
      email: 'csrf@ytstudio.dev',
      password: 'StrongPassword123!',
    });
    expect(loginRes.status).toBe(200);
    const refreshToken = extractCookie(loginRes.headers['set-cookie'], REFRESH_COOKIE_NAME)!;
    const csrfToken = extractCookie(loginRes.headers['set-cookie'], CSRF_COOKIE_NAME)!;
    expect(loginRes.body.data.csrfToken).toBe(csrfToken);

    // 3. /refresh without X-CSRF-Token header fails with 403 CSRF_TOKEN_INVALID
    const missingHeader = await request(testApp)
      .post('/api/v1/auth/refresh')
      .set('Cookie', [
        `${REFRESH_COOKIE_NAME}=${refreshToken}`,
        `${CSRF_COOKIE_NAME}=${csrfToken}`,
      ]);
    expect(missingHeader.status).toBe(403);
    expect(missingHeader.body.error.code).toBe('CSRF_TOKEN_INVALID');

    // 4. /refresh with forged header token fails with 403 CSRF_TOKEN_INVALID
    const forgedHeader = await request(testApp)
      .post('/api/v1/auth/refresh')
      .set('Cookie', [
        `${REFRESH_COOKIE_NAME}=${refreshToken}`,
        `${CSRF_COOKIE_NAME}=${csrfToken}`,
      ])
      .set('X-CSRF-Token', 'f'.repeat(64));
    expect(forgedHeader.status).toBe(403);
    expect(forgedHeader.body.error.code).toBe('CSRF_TOKEN_INVALID');

    // 5. /refresh with matching double-submit token succeeds and rotates CSRF token too
    const validRefresh = await request(testApp)
      .post('/api/v1/auth/refresh')
      .set('Cookie', [
        `${REFRESH_COOKIE_NAME}=${refreshToken}`,
        `${CSRF_COOKIE_NAME}=${csrfToken}`,
      ])
      .set('X-CSRF-Token', csrfToken);
    expect(validRefresh.status).toBe(200);
    expect(validRefresh.body.data.csrfToken).toHaveLength(64);
    expect(validRefresh.body.data.csrfToken).not.toBe(csrfToken);

    // 6. Strict createCsrfProtection() blocks state-changing requests lacking both cookie & header
    const blockedProtected = await request(testApp).post('/api/v1/cookie-protected');
    expect(blockedProtected.status).toBe(403);
    expect(blockedProtected.body.error.code).toBe('CSRF_TOKEN_INVALID');
  });
});
