import { describe, it, expect, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import { UserRole, UserStatus } from '@yt-studio/shared';
import { hashPassword, verifyPassword } from '../utils/password.js';
import { UserModel, type IUserDocument } from '../models/user.model.js';
import { type CreateUserRecord, type IUserRepository } from '../repositories/user.repository.js';
import { AuthTokenModel, type AuthTokenType, type IAuthTokenDocument } from '../models/auth-token.model.js';
import { type CreateAuthTokenRecord, type IAuthTokenRepository } from '../repositories/auth-token.repository.js';
import { RefreshTokenRepository } from '../repositories/refresh-token.repository.js';
import { type IMailerService } from '../services/mailer.service.js';
import { AuthService } from '../services/auth.service.js';
import { AuthController } from '../controllers/auth.controller.js';
import { createAuthRouter } from '../routes/auth.routes.js';
import { errorMiddleware } from '../middlewares/error.middleware.js';
import { requestIdMiddleware } from '../middlewares/request-id.middleware.js';
import { app as mainApp } from '../app.js';

class InMemoryUserRepository implements IUserRepository {
  private users: IUserDocument[] = [];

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

function createIsolatedAuthTestApp(repo: IUserRepository) {
  const testApp = express();
  testApp.use(express.json());
  testApp.use(requestIdMiddleware);

  const service = new AuthService(
    repo,
    new RefreshTokenRepository(),
    new NoopAuthTokenRepository(),
    noopMailer,
  );
  const controller = new AuthController(service);
  testApp.use('/api/v1/auth', createAuthRouter(controller));
  testApp.use(errorMiddleware);

  return testApp;
}

describe('Phase 17: User Model & Registration', () => {
  describe('Password Hashing (scrypt + timingSafeEqual)', () => {
    it('generates salted hashes that differ across calls and verify accurately', async () => {
      const hash1 = await hashPassword('MySecurePass123!');
      const hash2 = await hashPassword('MySecurePass123!');

      expect(hash1).toContain(':');
      expect(hash1).not.toBe(hash2);
      expect(await verifyPassword('MySecurePass123!', hash1)).toBe(true);
      expect(await verifyPassword('MySecurePass123!', hash2)).toBe(true);
      expect(await verifyPassword('WrongPassword!', hash1)).toBe(false);
      expect(await verifyPassword('MySecurePass123!', 'malformed-hash')).toBe(false);
    });
  });

  describe('User Mongoose Model', () => {
    it('normalizes email, strips passwordHash & __v in toJSON, and sets safe defaults', () => {
      const user = new UserModel({
        email: '  Elena.Studio@Example.COM ',
        name: '  Elena  ',
        passwordHash: 'salt:secret_hash_value',
      });

      expect(user.validateSync()).toBeUndefined();
      expect(user.email).toBe('elena.studio@example.com');
      expect(user.name).toBe('Elena');
      expect(user.role).toBe(UserRole.EDITOR);
      expect(user.status).toBe(UserStatus.PENDING_VERIFICATION);
      expect(user.emailVerified).toBe(false);
      expect(user.isDeleted).toBe(false);

      const serialized = user.toJSON();
      expect(serialized).toHaveProperty('id');
      expect(serialized).not.toHaveProperty('_id');
      expect(serialized).not.toHaveProperty('__v');
      expect(serialized).not.toHaveProperty('passwordHash');
    });

    it('fails schema validation when required fields are missing', () => {
      const invalidUser = new UserModel({ email: 'only-email@example.com' });
      const err = invalidUser.validateSync();
      expect(err).toBeDefined();
      expect(err?.errors['name']).toBeDefined();
      expect(err?.errors['passwordHash']).toBeDefined();
    });
  });

  describe('POST /api/v1/auth/register', () => {
    let repo: InMemoryUserRepository;
    let testApp: express.Express;

    beforeEach(() => {
      repo = new InMemoryUserRepository();
      testApp = createIsolatedAuthTestApp(repo);
    });

    it('registers a new user and returns 201 with sanitized user payload', async () => {
      const res = await request(testApp).post('/api/v1/auth/register').send({
        email: 'Marcus.Creator@Example.com',
        name: 'Marcus Creator',
        password: 'SuperSafePassword123!',
      });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);

      const user = res.body.data.user;
      expect(user.email).toBe('marcus.creator@example.com');
      expect(user.name).toBe('Marcus Creator');
      expect(user.role).toBe(UserRole.EDITOR);
      expect(user.status).toBe(UserStatus.PENDING_VERIFICATION);
      expect(user.emailVerified).toBe(false);
      expect(user).toHaveProperty('id');
      expect(user).not.toHaveProperty('passwordHash');
      expect(user).not.toHaveProperty('password');
      expect(user).not.toHaveProperty('__v');

      const stored = await repo.findByEmail('marcus.creator@example.com');
      expect(stored).not.toBeNull();
      expect(await verifyPassword('SuperSafePassword123!', stored!.passwordHash)).toBe(true);
    });

    it('prevents privilege escalation when client attempts to inject role or emailVerified', async () => {
      const res = await request(testApp).post('/api/v1/auth/register').send({
        email: 'attacker@example.com',
        name: 'Attacker',
        password: 'Password12345!',
        role: 'OWNER',
        emailVerified: true,
        status: 'ACTIVE',
      });

      expect(res.status).toBe(201);
      expect(res.body.data.user.role).toBe(UserRole.EDITOR);
      expect(res.body.data.user.emailVerified).toBe(false);
      expect(res.body.data.user.status).toBe(UserStatus.PENDING_VERIFICATION);
    });

    it('returns 409 Conflict when registering an existing email (case-insensitive)', async () => {
      await request(testApp).post('/api/v1/auth/register').send({
        email: 'agency@example.com',
        name: 'Aura Agency',
        password: 'Password12345!',
      });

      const duplicate = await request(testApp).post('/api/v1/auth/register').send({
        email: 'AGENCY@example.com',
        name: 'Aura Duplicate',
        password: 'AnotherPassword123!',
      });

      expect(duplicate.status).toBe(409);
      expect(duplicate.body.success).toBe(false);
      expect(duplicate.body.error.code).toBe('CONFLICT');
    });

    it('returns 400 VALIDATION_ERROR on main Express app for invalid registration payload', async () => {
      const res = await request(mainApp).post('/api/v1/auth/register').send({
        email: 'not-an-email',
        name: '',
        password: '123',
      });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(Array.isArray(res.body.error.details)).toBe(true);
      expect(res.body.error.details.length).toBeGreaterThanOrEqual(3);
    });
  });
});
