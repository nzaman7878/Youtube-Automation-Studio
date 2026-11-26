import { BaseRepository } from './base.repository.js';
import { RefreshTokenModel, type IRefreshTokenDocument } from '../models/refresh-token.model.js';

export interface CreateRefreshTokenRecord {
  userId: string;
  familyId: string;
  tokenHash: string;
  expiresAt: Date;
  ipAddress?: string;
  userAgent?: string;
}

export interface IRefreshTokenRepository {
  createToken(data: CreateRefreshTokenRecord): Promise<IRefreshTokenDocument>;
  findByTokenHash(tokenHash: string): Promise<IRefreshTokenDocument | null>;
  markRotated(tokenHash: string, replacedByTokenHash: string): Promise<void>;
  revokeFamily(familyId: string): Promise<void>;
  revokeAllForUser(userId: string): Promise<void>;
}

export class RefreshTokenRepository
  extends BaseRepository<IRefreshTokenDocument>
  implements IRefreshTokenRepository
{
  constructor() {
    super(RefreshTokenModel);
  }

  public async createToken(data: CreateRefreshTokenRecord): Promise<IRefreshTokenDocument> {
    return this.create(data);
  }

  public async findByTokenHash(tokenHash: string): Promise<IRefreshTokenDocument | null> {
    return this.findOne({ tokenHash });
  }

  public async markRotated(tokenHash: string, replacedByTokenHash: string): Promise<void> {
    await this.model
      .updateOne(
        { tokenHash },
        {
          $set: {
            revokedAt: new Date(),
            replacedByTokenHash,
          },
        },
      )
      .exec();
  }

  public async revokeFamily(familyId: string): Promise<void> {
    await this.model
      .updateMany(
        { familyId, revokedAt: null },
        {
          $set: {
            revokedAt: new Date(),
          },
        },
      )
      .exec();
  }

  public async revokeAllForUser(userId: string): Promise<void> {
    await this.model
      .updateMany(
        { userId, revokedAt: null },
        {
          $set: {
            revokedAt: new Date(),
          },
        },
      )
      .exec();
  }
}

export const refreshTokenRepository = new RefreshTokenRepository();
