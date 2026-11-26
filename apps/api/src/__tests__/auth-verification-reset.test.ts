import { describe, it, expect, beforeEach } from 'vitest';
import express from 'express';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { UserStatus } from '@yt-studio/shared';
import { hashToken } from '../utils/jwt.js';
import { UserModel, type IUserDocument } from '../models/user.model.js';
import { RefreshTokenModel, type IRefreshTokenDocument } from '../models/refresh-token.model.js';
import {
  AuthTokenModel,
  type AuthTokenType,
  type IAuthTokenDocument,
} from '../models/auth-token.model.js';
import { type CreateUserRecord, type IUserRepository } from '../repositories/user.repository.js';
import {
  type CreateRefreshTokenRecord,
  type IRefreshTokenRepository,
} from '../repositories/refresh-token.repository.js';
import {
  type CreateAuthTokenRecord,
  type IAuthTokenRepository,
} from '../repositories/auth-token.repository.js';
import { type EmailDispatchPayload, type IMailerService } from '../services/mailer.service.js';
import { AuthService } from '../services/auth.service.js';
import { AuthController, REFRESH_COOKIE_NAME } from '../controllers/auth.controller.js';
import { CSRF_COOKIE_NAME } from '../middlewares/csrf.middleware.js';
import { createAuthRouter } from '../routes/auth.routes.js';
import { errorMiddleware } from '../middlewares/error.middleware.js';
import { requestIdMiddleware } from '../middlewares/request-id.middleware.js';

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

class InMemoryAuthTokenRepository implements IAuthTokenRepository {
  public records: IAuthTokenDocument[] = [];

  public async createToken(data: CreateAuthTokenRecord): Promise<IAuthTokenDocument> {
    const doc = new AuthTokenModel(data);
    this.records.push(doc);
    return doc;
  }

  public async findValidToken(
    tokenHash: string,
    type: AuthTokenType,
  ): Promise<IAuthTokenDocument | null> {
    const now = Date.now();
    return (
      this.records.find(
        (r) =>
          r.tokenHash === tokenHash &&
          r.type === type &&
          r.usedAt === null &&
          r.expiresAt.getTime() > now,
      ) ?? null
    );
  }

  public async markUsed(tokenHash: string): Promise<void> {
    const record = this.records.find((r) => r.tokenHash === tokenHash);
    if (record) record.usedAt = new Date();
  }

  public async invalidateExisting(userId: string, type: AuthTokenType): Promise<void> {
    for (const r of this.records) {
      if (r.userId === userId && r.type === type && r.usedAt === null) {
        r.usedAt = new Date();
      }
    }
  }
}

class CaptureMailerService implements IMailerService {
  public sent: EmailDispatchPayload[] = [];

  public async sendVerificationEmail(to: string, name: string, token: string): Promise<void> {
    this.sent.push({ to, name, type: 'EMAIL_VERIFICATION', token });
  }

  public async sendPasswordResetEmail(to: string, name: string, token: string): Promise<void> {
    this.sent.push({ to, name, type: 'PASSWORD_RESET', token });
  }
}

function createVerificationTestApp() {
  const userRepo = new InMemoryUserRepository();
  const refreshRepo = new InMemoryRefreshTokenRepository();
  const authTokenRepo = new InMemoryAuthTokenRepository();
  const mailer = new CaptureMailerService();

  const service = new AuthService(userRepo, refreshRepo, authTokenRepo, mailer);
  const controller = new AuthController(service);

  const testApp = express();
  testApp.use(express.json());
  testApp.use(cookieParser());
  testApp.use(requestIdMiddleware);
  testApp.use('/api/v1/auth', createAuthRouter(controller));
  testApp.use(errorMiddleware);

  return { testApp, userRepo, refreshRepo, authTokenRepo, mailer };
}

describe('Phase 19: Email Verification & Password Reset', () => {
  let testApp: express.Express;
  let refreshRepo: InMemoryRefreshTokenRepository;
  let authTokenRepo: InMemoryAuthTokenRepository;
  let mailer: CaptureMailerService;

  beforeEach(() => {
    const setup = createVerificationTestApp();
    testApp = setup.testApp;
    refreshRepo = setup.refreshRepo;
    authTokenRepo = setup.authTokenRepo;
    mailer = setup.mailer;
  });

  it('dispatches verification email on registration and verifies email on single-use token', async () => {
    const regRes = await request(testApp).post('/api/v1/auth/register').send({
      email: 'verify@example.com',
      name: 'Verify Creator',
      password: 'Password1234!',
    });

    expect(regRes.status).toBe(201);
    expect(regRes.body.data.user.emailVerified).toBe(false);
    expect(regRes.body.data.user.status).toBe(UserStatus.PENDING_VERIFICATION);
    expect(mailer.sent).toHaveLength(1);

    const rawToken = mailer.sent[0]!.token;
    expect(rawToken).toHaveLength(64);
    // Stored token must be hashed (never plaintext)
    expect(authTokenRepo.records[0]!.tokenHash).toBe(hashToken(rawToken));
    expect(authTokenRepo.records[0]!.tokenHash).not.toBe(rawToken);

    const verifyRes = await request(testApp)
      .post('/api/v1/auth/verify-email')
      .send({ token: rawToken });

    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.data.verified).toBe(true);
    expect(verifyRes.body.data.user.emailVerified).toBe(true);
    expect(verifyRes.body.data.user.status).toBe(UserStatus.ACTIVE);

    // Replaying the same verification token fails
    const replayRes = await request(testApp)
      .post('/api/v1/auth/verify-email')
      .send({ token: rawToken });
    expect(replayRes.status).toBe(400);
    expect(replayRes.body.error.code).toBe('BAD_REQUEST');
  });

  it('invalidates previous token on resendVerification and prevents email enumeration', async () => {
    await request(testApp).post('/api/v1/auth/register').send({
      email: 'resend@example.com',
      name: 'Resend User',
      password: 'Password1234!',
    });

    const firstToken = mailer.sent[0]!.token;

    const resendRes = await request(testApp)
      .post('/api/v1/auth/resend-verification')
      .send({ email: 'resend@example.com' });
    expect(resendRes.status).toBe(200);
    expect(mailer.sent).toHaveLength(2);

    const secondToken = mailer.sent[1]!.token;
    expect(secondToken).not.toBe(firstToken);

    // Old token invalidated
    const oldAttempt = await request(testApp)
      .post('/api/v1/auth/verify-email')
      .send({ token: firstToken });
    expect(oldAttempt.status).toBe(400);

    // New token succeeds
    const newAttempt = await request(testApp)
      .post('/api/v1/auth/verify-email')
      .send({ token: secondToken });
    expect(newAttempt.status).toBe(200);

    // Unknown email returns identical 200 without dispatching email
    const unknownRes = await request(testApp)
      .post('/api/v1/auth/resend-verification')
      .send({ email: 'nobody@example.com' });
    expect(unknownRes.status).toBe(200);
    expect(mailer.sent).toHaveLength(2);
  });

  it('resets password via single-use token, blocks old password, and revokes active sessions', async () => {
    await request(testApp).post('/api/v1/auth/register').send({
      email: 'reset@example.com',
      name: 'Reset Creator',
      password: 'OldPassword123!',
    });

    // Establish an active login session
    const loginRes = await request(testApp).post('/api/v1/auth/login').send({
      email: 'reset@example.com',
      password: 'OldPassword123!',
    });
    expect(loginRes.status).toBe(200);
    expect(refreshRepo.tokens).toHaveLength(1);
    expect(refreshRepo.tokens[0]!.revokedAt).toBeNull();

    const rawCookies = loginRes.headers['set-cookie'];
    const cookieList = Array.isArray(rawCookies) ? rawCookies : [String(rawCookies)];
    const refreshCookie = cookieList.find((c) => c.startsWith(`${REFRESH_COOKIE_NAME}=`))?.split(';')[0] ?? '';
    const csrfCookie = cookieList.find((c) => c.startsWith(`${CSRF_COOKIE_NAME}=`))?.split(';')[0] ?? '';
    const csrfToken = csrfCookie.split('=')[1] ?? '';

    // Request password reset
    const forgotRes = await request(testApp)
      .post('/api/v1/auth/forgot-password')
      .send({ email: 'reset@example.com' });
    expect(forgotRes.status).toBe(200);

    // Unknown email also returns 200 (anti-enumeration)
    const unknownForgot = await request(testApp)
      .post('/api/v1/auth/forgot-password')
      .send({ email: 'nonexistent@example.com' });
    expect(unknownForgot.status).toBe(200);

    const resetEmail = mailer.sent.find((m) => m.type === 'PASSWORD_RESET');
    expect(resetEmail).toBeDefined();

    // Complete password reset
    const resetRes = await request(testApp).post('/api/v1/auth/reset-password').send({
      token: resetEmail!.token,
      newPassword: 'BrandNewPassword999!',
    });
    expect(resetRes.status).toBe(200);
    expect(resetRes.body.data.passwordReset).toBe(true);

    // All existing refresh tokens were revoked on password reset
    expect(refreshRepo.tokens[0]!.revokedAt).toBeInstanceOf(Date);
    const refreshAttempt = await request(testApp)
      .post('/api/v1/auth/refresh')
      .set('Cookie', [`${REFRESH_COOKIE_NAME}=${refreshCookie.split('=')[1]}`, csrfCookie])
      .set('X-CSRF-Token', csrfToken);
    expect(refreshAttempt.status).toBe(401);

    // Old password rejected, new password succeeds
    const oldLogin = await request(testApp).post('/api/v1/auth/login').send({
      email: 'reset@example.com',
      password: 'OldPassword123!',
    });
    expect(oldLogin.status).toBe(401);

    const newLogin = await request(testApp).post('/api/v1/auth/login').send({
      email: 'reset@example.com',
      password: 'BrandNewPassword999!',
    });
    expect(newLogin.status).toBe(200);
  });

  it('rejects expired or unknown password reset tokens', async () => {
    const fakeToken = 'a'.repeat(64);
    const res = await request(testApp).post('/api/v1/auth/reset-password').send({
      token: fakeToken,
      newPassword: 'BrandNewPassword999!',
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
  });
});
