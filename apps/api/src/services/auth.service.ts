import crypto from 'node:crypto';
import {
  UserRole,
  UserStatus,
  type LoginUserInput,
  type RegisterUserInput,
} from '@yt-studio/shared';
import {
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
import { config } from '../config.js';
import { logger } from '../logger/index.js';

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

  constructor(
    userRepo: IUserRepository = userRepository,
    tokenRepo: IRefreshTokenRepository = refreshTokenRepository,
  ) {
    this.userRepo = userRepo;
    this.tokenRepo = tokenRepo;
  }

  /**
   * Registers a new user account with server-enforced defaults and scrypt password hashing.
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
    logger.info({ userId: publicUser.id }, 'New user registered');

    return publicUser;
  }

  /**
   * Authenticates credentials, issues JWT access token + rotating refresh token family.
   */
  public async login(input: LoginUserInput, meta: SessionMeta = {}): Promise<LoginResult> {
    const normalizedEmail = input.email.toLowerCase().trim();
    const userDoc = await this.userRepo.findByEmail(normalizedEmail, true);

    if (!userDoc) {
      throw new UnauthorizedError('Invalid email or password');
    }

    const passwordValid = await verifyPassword(input.password, userDoc.passwordHash);
    if (!passwordValid) {
      throw new UnauthorizedError('Invalid email or password');
    }

    if (userDoc.status === UserStatus.SUSPENDED) {
      throw new ForbiddenError('Account has been suspended');
    }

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
    } catch {
      const tokenHash = hashToken(rawRefreshToken);
      const record = await this.tokenRepo.findByTokenHash(tokenHash);
      if (record) {
        await this.tokenRepo.revokeFamily(record.familyId);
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
