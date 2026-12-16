import { type WorkspaceKeyScope } from '@yt-studio/shared';
import { BaseRepository } from './base.repository.js';
import { ApiKeyModel, type IApiKeyDocument } from '../models/api-key.model.js';

export interface CreateApiKeyRecord {
  workspaceId: string;
  name: string;
  keyPrefix: string;
  keyHash: string;
  scopes: WorkspaceKeyScope[];
  createdByUserId?: string;
  expiresAt?: Date;
}

export interface IApiKeyRepository {
  createKey(data: CreateApiKeyRecord): Promise<IApiKeyDocument>;
  findByIdInWorkspace(
    workspaceId: string,
    keyId: string,
  ): Promise<IApiKeyDocument | null>;
  listByWorkspace(workspaceId: string): Promise<IApiKeyDocument[]>;
  revokeInWorkspace(
    workspaceId: string,
    keyId: string,
  ): Promise<IApiKeyDocument | null>;
  findActiveByHash(keyHash: string): Promise<IApiKeyDocument | null>;
  touchLastUsed?(keyId: string): Promise<void>;
}

export class ApiKeyRepository
  extends BaseRepository<IApiKeyDocument>
  implements IApiKeyRepository
{
  constructor() {
    super(ApiKeyModel);
  }

  public async createKey(data: CreateApiKeyRecord): Promise<IApiKeyDocument> {
    return this.create({
      ...data,
      isDeleted: false,
    });
  }

  public async findByIdInWorkspace(
    workspaceId: string,
    keyId: string,
  ): Promise<IApiKeyDocument | null> {
    return this.model
      .findOne({ _id: keyId, workspaceId, isDeleted: false })
      .exec();
  }

  public async listByWorkspace(workspaceId: string): Promise<IApiKeyDocument[]> {
    return this.model
      .find({ workspaceId, isDeleted: false })
      .sort({ createdAt: -1 })
      .exec();
  }

  public async revokeInWorkspace(
    workspaceId: string,
    keyId: string,
  ): Promise<IApiKeyDocument | null> {
    return this.model
      .findOneAndUpdate(
        { _id: keyId, workspaceId, isDeleted: false, revokedAt: { $exists: false } },
        { $set: { revokedAt: new Date() } },
        { new: true },
      )
      .exec();
  }

  public async findActiveByHash(keyHash: string): Promise<IApiKeyDocument | null> {
    return this.model
      .findOne({ keyHash, isDeleted: false, revokedAt: { $exists: false } })
      .select('+keyHash')
      .exec();
  }

  public async touchLastUsed(keyId: string): Promise<void> {
    await this.model
      .updateOne({ _id: keyId }, { $set: { lastUsedAt: new Date() } })
      .exec();
  }
}

export const apiKeyRepository = new ApiKeyRepository();
