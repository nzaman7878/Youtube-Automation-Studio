import { UserRole, UserStatus, type RegisterUserInput } from '@yt-studio/shared';
import { ConflictError } from '../errors/app-error.js';
import { hashPassword } from '../utils/password.js';
import { userRepository, type IUserRepository } from '../repositories/user.repository.js';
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
  createdAt: Date;
  updatedAt: Date;
}

export class AuthService {
  private readonly userRepo: IUserRepository;

  constructor(userRepo: IUserRepository = userRepository) {
    this.userRepo = userRepo;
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
}

export const authService = new AuthService();
