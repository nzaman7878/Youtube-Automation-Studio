import { describe, it, expect, beforeEach } from 'vitest';
import express from 'express';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { UserRole, UserStatus } from '@yt-studio/shared';
import {
  hashToken,
  parseDurationToMs,
  signAccessToken,
  signRefreshToken,
  verifyAccessToken,
  verifyRefreshToken,
} from '../utils/jwt.js';
import { UserModel, type IUserDocument } from '../models/user.model.js';
import { RefreshTokenModel, type IRefreshTokenDocument } from '../models/refresh-token.model.js';
import { type CreateUserRecord, type IUserRepository } from '../repositories/user.repository.js';
import {
  type CreateRefreshTokenRecord,
  type IRefreshTokenRepository,
} from '../repositories/refresh-token.repository.js';
import { AuthTokenModel, type AuthTokenType, type IAuthTokenDocument } from '../models/auth-token.model.js';
import {
  type CreateAuthTokenRecord,
  type IAuthTokenRepository,
} from '../repositories/auth-token.repository.js';
import { type IMailerService } from '../services/mailer.service.js';
import { AuthService } from '../services/auth.service.js';
import { AuthController, REFRESH_COOKIE_NAME } from '../controllers/auth.controller.js';
import { CSRF_COOKIE_NAME } from '../middlewares/csrf.middleware.js';
import { createAuthRouter } from '../routes/auth.routes.js';
import { errorMiddleware } from '../middlewares/error.middleware.js';
import { requestIdMiddleware } from '../middlewares/request-id.middleware.js';
import { app as mainApp } from '../app.js';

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
    if (user) {
      user.lastLoginAt = new Date();
    }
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
    if (user) {
      user.passwordHash = passwordHash;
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
    for (const token of this.tokens) {
      if (token.familyId === familyId && token.revokedAt === null) {
        token.revokedAt = new Date();
      }
    }
  }

  public async revokeAllForUser(userId: string): Promise<void> {
    for (const token of this.tokens) {
      if (token.userId === userId && token.revokedAt === null) {
        token.revokedAt = new Date();
      }
    }
  }
}

function createAuthTestApp() {
  const userRepo = new InMemoryUserRepository();
  const tokenRepo = new InMemoryRefreshTokenRepository();
  const service = new AuthService(userRepo, tokenRepo, new NoopAuthTokenRepository(), noopMailer);
  const controller = new AuthController(service);

  const testApp = express();
  testApp.use(express.json());
  testApp.use(cookieParser());
  testApp.use(requestIdMiddleware);
  testApp.use('/api/v1/auth', createAuthRouter(controller));
  testApp.use(errorMiddleware);

  return { testApp, userRepo, tokenRepo };
}

function extractCookieValue(setCookieHeader: string[] | string | undefined, name: string): string {
  const cookies = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  const matched = cookies.find((c) => c.startsWith(`${name}=`));
  if (!matched) return '';
  return matched.split(';')[0]?.slice(name.length + 1) ?? '';
}

describe('Phase 18: Login, JWT & Rotating Refresh Tokens', () => {
  describe('JWT & Duration Utilities', () => {
    it('signs and verifies access and refresh tokens cleanly', () => {
      const access = signAccessToken({
        sub: 'user-123',
        email: 'user@example.com',
        role: UserRole.EDITOR,
      });
      const decodedAccess = verifyAccessToken(access);
      expect(decodedAccess.sub).toBe('user-123');
      expect(decodedAccess.type).toBe('access');
      expect(decodedAccess.role).toBe(UserRole.EDITOR);

      const refresh = signRefreshToken({
        sub: 'user-123',
        familyId: 'fam-999',
        jti: 'jti-1',
      });
      const decodedRefresh = verifyRefreshToken(refresh);
      expect(decodedRefresh.sub).toBe('user-123');
      expect(decodedRefresh.familyId).toBe('fam-999');
      expect(decodedRefresh.type).toBe('refresh');

      // Cannot verify a refresh token as an access token
      expect(() => verifyAccessToken(refresh)).toThrowError();
    });

    it('computes deterministic SHA-256 token hashes and duration ms', () => {
      expect(hashToken('abc')).toHaveLength(64);
      expect(hashToken('abc')).toBe(hashToken('abc'));
      expect(parseDurationToMs('15m')).toBe(900_000);
      expect(parseDurationToMs('7d')).toBe(7 * 24 * 60 * 60 * 1000);
    });
  });

  describe('Authentication Session & Rotation Flows', () => {
    let testApp: express.Express;
    let userRepo: InMemoryUserRepository;
    let tokenRepo: InMemoryRefreshTokenRepository;

    beforeEach(async () => {
      const setup = createAuthTestApp();
      testApp = setup.testApp;
      userRepo = setup.userRepo;
      tokenRepo = setup.tokenRepo;

      await request(testApp).post('/api/v1/auth/register').send({
        email: 'creator@example.com',
        name: 'Marcus Studio',
        password: 'StrongPassword123!',
      });
    });

    it('logs in with valid credentials, returns accessToken, and sets httpOnly Strict refresh cookie', async () => {
      const res = await request(testApp).post('/api/v1/auth/login').send({
        email: 'CREATOR@example.com',
        password: 'StrongPassword123!',
      });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.accessToken).toBeTruthy();
      expect(res.body.data.user.email).toBe('creator@example.com');
      expect(res.body.data.user).not.toHaveProperty('passwordHash');

      const rawCookies = res.headers['set-cookie'];
      const cookieHeader = Array.isArray(rawCookies) ? rawCookies.join(';') : String(rawCookies);
      expect(cookieHeader).toContain(`${REFRESH_COOKIE_NAME}=`);
      expect(cookieHeader).toContain('HttpOnly');
      expect(cookieHeader).toContain('SameSite=Strict');
      expect(cookieHeader).toContain('Path=/api/v1/auth');
      expect(tokenRepo.tokens).toHaveLength(1);
    });

    it('rejects invalid password with generic 401 UNAUTHORIZED', async () => {
      const res = await request(testApp).post('/api/v1/auth/login').send({
        email: 'creator@example.com',
        password: 'WrongPassword!',
      });

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
    });

    it('blocks suspended accounts with 403 FORBIDDEN', async () => {
      const user = await userRepo.findByEmail('creator@example.com');
      user!.status = UserStatus.SUSPENDED;

      const res = await request(testApp).post('/api/v1/auth/login').send({
        email: 'creator@example.com',
        password: 'StrongPassword123!',
      });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });

    it('protects GET /api/v1/auth/me with Bearer JWT authentication', async () => {
      const unauth = await request(testApp).get('/api/v1/auth/me');
      expect(unauth.status).toBe(401);

      const loginRes = await request(testApp).post('/api/v1/auth/login').send({
        email: 'creator@example.com',
        password: 'StrongPassword123!',
      });
      const accessToken = loginRes.body.data.accessToken as string;

      const meRes = await request(testApp)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${accessToken}`);

      expect(meRes.status).toBe(200);
      expect(meRes.body.data.user.email).toBe('creator@example.com');
    });

    it('rotates refresh token on /refresh and detects replay reuse by revoking entire family', async () => {
      const loginRes = await request(testApp).post('/api/v1/auth/login').send({
        email: 'creator@example.com',
        password: 'StrongPassword123!',
      });

      const firstRefreshToken = extractCookieValue(
        loginRes.headers['set-cookie'],
        REFRESH_COOKIE_NAME,
      );
      const firstCsrfToken = extractCookieValue(loginRes.headers['set-cookie'], CSRF_COOKIE_NAME);
      expect(firstRefreshToken).toBeTruthy();
      expect(firstCsrfToken).toBeTruthy();

      // Valid rotation (with double-submit CSRF cookie + header)
      const refreshRes = await request(testApp)
        .post('/api/v1/auth/refresh')
        .set('Cookie', [
          `${REFRESH_COOKIE_NAME}=${firstRefreshToken}`,
          `${CSRF_COOKIE_NAME}=${firstCsrfToken}`,
        ])
        .set('X-CSRF-Token', firstCsrfToken!);

      expect(refreshRes.status).toBe(200);
      expect(refreshRes.body.data.accessToken).toBeTruthy();
      const secondRefreshToken = extractCookieValue(
        refreshRes.headers['set-cookie'],
        REFRESH_COOKIE_NAME,
      );
      const secondCsrfToken = extractCookieValue(
        refreshRes.headers['set-cookie'],
        CSRF_COOKIE_NAME,
      );
      expect(secondRefreshToken).toBeTruthy();
      expect(secondCsrfToken).toBeTruthy();
      expect(secondRefreshToken).not.toBe(firstRefreshToken);

      // Replay attack: attacker re-submits the already-rotated first token
      const replayRes = await request(testApp)
        .post('/api/v1/auth/refresh')
        .set('Cookie', [
          `${REFRESH_COOKIE_NAME}=${firstRefreshToken}`,
          `${CSRF_COOKIE_NAME}=${secondCsrfToken}`,
        ])
        .set('X-CSRF-Token', secondCsrfToken!);

      expect(replayRes.status).toBe(401);
      expect(replayRes.body.error.message).toContain('reuse detected');

      // Entire family is now revoked, so even the second token is rejected!
      const blockedSecondRes = await request(testApp)
        .post('/api/v1/auth/refresh')
        .set('Cookie', [
          `${REFRESH_COOKIE_NAME}=${secondRefreshToken}`,
          `${CSRF_COOKIE_NAME}=${secondCsrfToken}`,
        ])
        .set('X-CSRF-Token', secondCsrfToken!);

      expect(blockedSecondRes.status).toBe(401);
    });

    it('revokes session family and clears cookie on POST /api/v1/auth/logout', async () => {
      const loginRes = await request(testApp).post('/api/v1/auth/login').send({
        email: 'creator@example.com',
        password: 'StrongPassword123!',
      });
      const refreshToken = extractCookieValue(loginRes.headers['set-cookie'], REFRESH_COOKIE_NAME);
      const csrfToken = extractCookieValue(loginRes.headers['set-cookie'], CSRF_COOKIE_NAME);

      const logoutRes = await request(testApp)
        .post('/api/v1/auth/logout')
        .set('Cookie', [
          `${REFRESH_COOKIE_NAME}=${refreshToken}`,
          `${CSRF_COOKIE_NAME}=${csrfToken}`,
        ])
        .set('X-CSRF-Token', csrfToken!);

      expect(logoutRes.status).toBe(200);
      expect(logoutRes.body.data.loggedOut).toBe(true);
      expect(tokenRepo.tokens[0]?.revokedAt).toBeInstanceOf(Date);

      // Subsequent refresh fails after logout
      const afterLogout = await request(testApp)
        .post('/api/v1/auth/refresh')
        .set('Cookie', [
          `${REFRESH_COOKIE_NAME}=${refreshToken}`,
          `${CSRF_COOKIE_NAME}=${csrfToken}`,
        ])
        .set('X-CSRF-Token', csrfToken!);
      expect(afterLogout.status).toBe(401);
    });

    it('rejects missing refresh cookie on main Express app /api/v1/auth/refresh', async () => {
      const res = await request(mainApp).post('/api/v1/auth/refresh');
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
    });
  });
});
