import { BaseRepository } from './base.repository.js';
import {
  AuthTokenModel,
  type AuthTokenType,
  type IAuthTokenDocument,
} from '../models/auth-token.model.js';

export interface CreateAuthTokenRecord {
  userId: string;
  type: AuthTokenType;
  tokenHash: string;
  expiresAt: Date;
}

export interface IAuthTokenRepository {
  createToken(data: CreateAuthTokenRecord): Promise<IAuthTokenDocument>;
  findValidToken(tokenHash: string, type: AuthTokenType): Promise<IAuthTokenDocument | null>;
  markUsed(tokenHash: string): Promise<void>;
  invalidateExisting(userId: string, type: AuthTokenType): Promise<void>;
}

export class AuthTokenRepository
  extends BaseRepository<IAuthTokenDocument>
  implements IAuthTokenRepository
{
  constructor() {
    super(AuthTokenModel);
  }

  public async createToken(data: CreateAuthTokenRecord): Promise<IAuthTokenDocument> {
    return this.create(data);
  }

  public async findValidToken(
    tokenHash: string,
    type: AuthTokenType,
  ): Promise<IAuthTokenDocument | null> {
    return this.findOne({
      tokenHash,
      type,
      usedAt: null,
      expiresAt: { $gt: new Date() },
    });
  }

  public async markUsed(tokenHash: string): Promise<void> {
    await this.model
      .updateOne(
        { tokenHash },
        {
          $set: { usedAt: new Date() },
        },
      )
      .exec();
  }

  public async invalidateExisting(userId: string, type: AuthTokenType): Promise<void> {
    await this.model
      .updateMany(
        { userId, type, usedAt: null },
        {
          $set: { usedAt: new Date() },
        },
      )
      .exec();
  }
}

export const authTokenRepository = new AuthTokenRepository();
