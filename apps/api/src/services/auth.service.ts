import crypto from 'node:crypto';
import {
  AuditAction,
  AuditTarget,
  UserRole,
  UserStatus,
  type LoginUserInput,
  type RegisterUserInput,
} from '@yt-studio/shared';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
} from '../errors/app-error.js';
import { hashPassword, verifyPassword } from '../utils/password.js';
import {
  hashToken,
  parseDurationToMs,
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
} from '../utils/jwt.js';
import { userRepository, type IUserRepository } from '../repositories/user.repository.js';
import {
  refreshTokenRepository,
  type IRefreshTokenRepository,
} from '../repositories/refresh-token.repository.js';
import {
  authTokenRepository,
  type IAuthTokenRepository,
} from '../repositories/auth-token.repository.js';
import { AuthTokenType } from '../models/auth-token.model.js';
import { mailerService, type IMailerService } from './mailer.service.js';
import { bruteForceService, type IBruteForceService } from './brute-force.service.js';
import { auditService, type IAuditService } from './audit.service.js';
import { config } from '../config.js';
import { logger } from '../logger/index.js';

const EMAIL_VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;
const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000;

export interface PublicUserDto {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  status: UserStatus;
  emailVerified: boolean;
  profile: {
    avatarUrl?: string;
    timezone: string;
    bio?: string;
  };
  lastLoginAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface SessionMeta {
  ipAddress?: string;
  userAgent?: string;
}

export interface LoginResult {
  user: PublicUserDto;
  accessToken: string;
  refreshToken: string;
}

export interface RefreshResult {
  accessToken: string;
  refreshToken: string;
}

export class AuthService {
  private readonly userRepo: IUserRepository;
  private readonly tokenRepo: IRefreshTokenRepository;
  private readonly authTokenRepo: IAuthTokenRepository;
  private readonly mailer: IMailerService;
  private readonly bruteForce: IBruteForceService;
  private readonly audit: IAuditService;

  constructor(
    userRepo: IUserRepository = userRepository,
    tokenRepo: IRefreshTokenRepository = refreshTokenRepository,
    authTokenRepo: IAuthTokenRepository = authTokenRepository,
    mailer: IMailerService = mailerService,
    bruteForce: IBruteForceService = bruteForceService,
    audit: IAuditService = auditService,
  ) {
    this.userRepo = userRepo;
    this.tokenRepo = tokenRepo;
    this.authTokenRepo = authTokenRepo;
    this.mailer = mailer;
    this.bruteForce = bruteForce;
    this.audit = audit;
  }

  private async issueAuthToken(
    userId: string,
    type: AuthTokenType,
    ttlMs: number,
  ): Promise<string> {
    await this.authTokenRepo.invalidateExisting(userId, type);

    const rawToken = crypto.randomBytes(32).toString('hex');
    await this.authTokenRepo.createToken({
      userId,
      type,
      tokenHash: hashToken(rawToken),
      expiresAt: new Date(Date.now() + ttlMs),
    });

    return rawToken;
  }

  /**
   * Registers a new user account, hashes password with scrypt, and sends an email verification token.
   */
  public async register(input: RegisterUserInput): Promise<PublicUserDto> {
    const normalizedEmail = input.email.toLowerCase().trim();

    const alreadyExists = await this.userRepo.existsByEmail(normalizedEmail);
    if (alreadyExists) {
      throw new ConflictError('An account with this email already exists');
    }

    const passwordHash = await hashPassword(input.password);

    const createdUser = await this.userRepo.createUser({
      email: normalizedEmail,
      name: input.name.trim(),
      passwordHash,
      // Enforce default role & verification state server-side; ignore client-supplied privileges
      role: UserRole.EDITOR,
      status: UserStatus.PENDING_VERIFICATION,
      emailVerified: false,
      profile: {
        timezone: 'UTC',
      },
    });

    const publicUser = createdUser.toJSON() as unknown as PublicUserDto;
    const verificationToken = await this.issueAuthToken(
      publicUser.id,
      AuthTokenType.EMAIL_VERIFICATION,
      EMAIL_VERIFICATION_TTL_MS,
    );
    await this.mailer.sendVerificationEmail(publicUser.email, publicUser.name, verificationToken);

    logger.info({ userId: publicUser.id }, 'New user registered');

    return publicUser;
  }

  /**
   * Verifies a user's email address using a single-use verification token.
   */
  public async verifyEmail(rawToken: string): Promise<PublicUserDto> {
    const tokenHash = hashToken(rawToken);
    const tokenRecord = await this.authTokenRepo.findValidToken(
      tokenHash,
      AuthTokenType.EMAIL_VERIFICATION,
    );

    if (!tokenRecord) {
      throw new BadRequestError('Invalid or expired verification token');
    }

    await this.authTokenRepo.markUsed(tokenHash);
    const updatedUser = await this.userRepo.markEmailVerified(tokenRecord.userId);
    if (!updatedUser) {
      throw new NotFoundError('User account not found');
    }

    logger.info({ userId: tokenRecord.userId }, 'User email verified');
    return updatedUser.toJSON() as unknown as PublicUserDto;
  }

  /**
   * Re-issues an email verification token when account exists and is unverified (anti-enumeration).
   */
  public async resendVerification(email: string): Promise<void> {
    const normalizedEmail = email.toLowerCase().trim();
    const userDoc = await this.userRepo.findByEmail(normalizedEmail);

    if (!userDoc || userDoc.emailVerified || userDoc.status === UserStatus.SUSPENDED) {
      return;
    }

    const publicUser = userDoc.toJSON() as unknown as PublicUserDto;
    const verificationToken = await this.issueAuthToken(
      publicUser.id,
      AuthTokenType.EMAIL_VERIFICATION,
      EMAIL_VERIFICATION_TTL_MS,
    );
    await this.mailer.sendVerificationEmail(publicUser.email, publicUser.name, verificationToken);
  }

  /**
   * Initiates password reset by emailing a single-use 1-hour reset token (anti-enumeration).
   */
  public async forgotPassword(email: string): Promise<void> {
    const normalizedEmail = email.toLowerCase().trim();
    const userDoc = await this.userRepo.findByEmail(normalizedEmail);

    if (!userDoc || userDoc.status === UserStatus.SUSPENDED) {
      return;
    }

    const publicUser = userDoc.toJSON() as unknown as PublicUserDto;
    const resetToken = await this.issueAuthToken(
      publicUser.id,
      AuthTokenType.PASSWORD_RESET,
      PASSWORD_RESET_TTL_MS,
    );
    await this.mailer.sendPasswordResetEmail(publicUser.email, publicUser.name, resetToken);
  }

  /**
   * Completes password reset, marks token used, and revokes all active refresh token families.
   */
  public async resetPassword(rawToken: string, newPassword: string): Promise<void> {
    const tokenHash = hashToken(rawToken);
    const tokenRecord = await this.authTokenRepo.findValidToken(
      tokenHash,
      AuthTokenType.PASSWORD_RESET,
    );

    if (!tokenRecord) {
      throw new BadRequestError('Invalid or expired password reset token');
    }

    const userDoc = await this.userRepo.findById(tokenRecord.userId);
    if (!userDoc || userDoc.status === UserStatus.SUSPENDED) {
      throw new BadRequestError('Invalid or expired password reset token');
    }

    const nextHash = await hashPassword(newPassword);
    await this.userRepo.updatePasswordHash(tokenRecord.userId, nextHash);
    await this.authTokenRepo.markUsed(tokenHash);
    await this.tokenRepo.revokeAllForUser(tokenRecord.userId);
    await this.bruteForce.recordSuccess(userDoc.email);

    logger.info({ userId: tokenRecord.userId }, 'Password reset completed and active sessions revoked');
  }

  /**
   * Authenticates credentials, issues JWT access token + rotating refresh token family.
   */
  public async login(input: LoginUserInput, meta: SessionMeta = {}): Promise<LoginResult> {
    const normalizedEmail = input.email.toLowerCase().trim();
    await this.bruteForce.assertNotLocked(normalizedEmail, meta.ipAddress);

    const userDoc = await this.userRepo.findByEmail(normalizedEmail, true);

    if (!userDoc) {
      await this.bruteForce.recordFailure(normalizedEmail, meta.ipAddress);
      throw new UnauthorizedError('Invalid email or password');
    }

    const passwordValid = await verifyPassword(input.password, userDoc.passwordHash);
    if (!passwordValid) {
      await this.bruteForce.recordFailure(normalizedEmail, meta.ipAddress);
      throw new UnauthorizedError('Invalid email or password');
    }

    if (userDoc.status === UserStatus.SUSPENDED) {
      throw new ForbiddenError('Account has been suspended');
    }

    await this.bruteForce.recordSuccess(normalizedEmail, meta.ipAddress);

    const publicUser = userDoc.toJSON() as unknown as PublicUserDto;
    const familyId = crypto.randomUUID();
    const jti = crypto.randomUUID();

    const accessToken = signAccessToken({
      sub: publicUser.id,
      email: publicUser.email,
      role: publicUser.role,
    });

    const refreshToken = signRefreshToken({
      sub: publicUser.id,
      familyId,
      jti,
    });

    const expiresAt = new Date(Date.now() + parseDurationToMs(config.JWT_REFRESH_EXPIRES_IN));

    await this.tokenRepo.createToken({
      userId: publicUser.id,
      familyId,
      tokenHash: hashToken(refreshToken),
      expiresAt,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    await this.userRepo.updateLastLogin(publicUser.id);
    logger.info({ userId: publicUser.id, familyId }, 'User authenticated');
    await this.audit.recordSafe({
      userId: publicUser.id,
      action: AuditAction.LOGIN,
      targetType: AuditTarget.USER,
      targetId: publicUser.id,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      metadata: { familyId },
    });

    return {
      user: publicUser,
      accessToken,
      refreshToken,
    };
  }

  /**
   * Rotates a valid refresh token. Detects replay reuse of revoked tokens and invalidates the full family.
   */
  public async refreshSession(rawRefreshToken: string, meta: SessionMeta = {}): Promise<RefreshResult> {
    const payload = verifyRefreshToken(rawRefreshToken);
    const tokenHash = hashToken(rawRefreshToken);
    const storedRecord = await this.tokenRepo.findByTokenHash(tokenHash);

    if (!storedRecord) {
      throw new UnauthorizedError('Refresh session not found');
    }

    // Replay attack detection: if this token was already rotated/revoked, nuke the entire family
    if (storedRecord.revokedAt !== null) {
      logger.warn(
        { userId: storedRecord.userId, familyId: storedRecord.familyId },
        'Refresh token reuse detected — revoking entire token family',
      );
      await this.tokenRepo.revokeFamily(storedRecord.familyId);
      throw new UnauthorizedError('Refresh token reuse detected; session revoked');
    }

    if (storedRecord.expiresAt.getTime() <= Date.now()) {
      throw new UnauthorizedError('Refresh token expired');
    }

    const userDoc = await this.userRepo.findById(payload.sub);
    if (!userDoc || userDoc.status === UserStatus.SUSPENDED) {
      await this.tokenRepo.revokeFamily(storedRecord.familyId);
      throw new UnauthorizedError('Account unavailable');
    }

    const publicUser = userDoc.toJSON() as unknown as PublicUserDto;
    const nextJti = crypto.randomUUID();

    const nextAccessToken = signAccessToken({
      sub: publicUser.id,
      email: publicUser.email,
      role: publicUser.role,
    });

    const nextRefreshToken = signRefreshToken({
      sub: publicUser.id,
      familyId: storedRecord.familyId,
      jti: nextJti,
    });

    const nextHash = hashToken(nextRefreshToken);
    const expiresAt = new Date(Date.now() + parseDurationToMs(config.JWT_REFRESH_EXPIRES_IN));

    await this.tokenRepo.markRotated(tokenHash, nextHash);
    await this.tokenRepo.createToken({
      userId: publicUser.id,
      familyId: storedRecord.familyId,
      tokenHash: nextHash,
      expiresAt,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return {
      accessToken: nextAccessToken,
      refreshToken: nextRefreshToken,
    };
  }

  /**
   * Revokes the active refresh token family on explicit user logout.
   */
  public async logout(rawRefreshToken?: string): Promise<void> {
    if (!rawRefreshToken) return;

    try {
      const payload = verifyRefreshToken(rawRefreshToken);
      await this.tokenRepo.revokeFamily(payload.familyId);
      await this.audit.recordSafe({
        userId: payload.sub,
        action: AuditAction.LOGOUT,
        targetType: AuditTarget.USER,
        targetId: payload.sub,
        metadata: { familyId: payload.familyId },
      });
    } catch {
      const tokenHash = hashToken(rawRefreshToken);
      const record = await this.tokenRepo.findByTokenHash(tokenHash);
      if (record) {
        await this.tokenRepo.revokeFamily(record.familyId);
        await this.audit.recordSafe({
          userId: record.userId,
          action: AuditAction.LOGOUT,
          targetType: AuditTarget.USER,
          targetId: record.userId,
          metadata: { familyId: record.familyId },
        });
      }
    }
  }

  /**
   * Loads fresh profile data for the authenticated user.
   */
  public async getProfile(userId: string): Promise<PublicUserDto> {
    const userDoc = await this.userRepo.findById(userId);
    if (!userDoc) {
      throw new NotFoundError('User account not found');
    }
    return userDoc.toJSON() as unknown as PublicUserDto;
  }
}

export const authService = new AuthService();
