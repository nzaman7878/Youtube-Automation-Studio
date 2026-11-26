import { UserRole, UserStatus, type UserProfile } from '@yt-studio/shared';
import { BaseRepository } from './base.repository.js';
import { UserModel, type IUserDocument } from '../models/user.model.js';

export interface CreateUserRecord {
  email: string;
  name: string;
  passwordHash: string;
  role: UserRole;
  status: UserStatus;
  emailVerified: boolean;
  profile: UserProfile;
}

export interface IUserRepository {
  findById(id: string): Promise<IUserDocument | null>;
  findByEmail(email: string, includePasswordHash?: boolean): Promise<IUserDocument | null>;
  existsByEmail(email: string): Promise<boolean>;
  createUser(data: CreateUserRecord): Promise<IUserDocument>;
  updateLastLogin(id: string): Promise<void>;
  markEmailVerified(id: string): Promise<IUserDocument | null>;
  updatePasswordHash(id: string, passwordHash: string): Promise<void>;
}

export class UserRepository extends BaseRepository<IUserDocument> implements IUserRepository {
  constructor() {
    super(UserModel);
  }

  public async findByEmail(
    email: string,
    includePasswordHash = false,
  ): Promise<IUserDocument | null> {
    const normalizedEmail = email.toLowerCase().trim();
    const query = this.model.findOne({ email: normalizedEmail });
    if (includePasswordHash) {
      query.select('+passwordHash');
    }
    return query.exec();
  }

  public async existsByEmail(email: string): Promise<boolean> {
    return this.exists({ email: email.toLowerCase().trim() });
  }

  public async createUser(data: CreateUserRecord): Promise<IUserDocument> {
    return this.create({
      ...data,
      email: data.email.toLowerCase().trim(),
      name: data.name.trim(),
    });
  }

  public async updateLastLogin(id: string): Promise<void> {
    await this.model.updateOne({ _id: id }, { $set: { lastLoginAt: new Date() } }).exec();
  }

  public async markEmailVerified(id: string): Promise<IUserDocument | null> {
    return this.model
      .findByIdAndUpdate(
        id,
        {
          $set: {
            emailVerified: true,
            status: UserStatus.ACTIVE,
          },
        },
        { new: true },
      )
      .exec();
  }

  public async updatePasswordHash(id: string, passwordHash: string): Promise<void> {
    await this.model.updateOne({ _id: id }, { $set: { passwordHash } }).exec();
  }
}

export const userRepository = new UserRepository();
