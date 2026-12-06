import { type QueryFilter } from 'mongoose';
import {
  type EncryptedToken,
  type ListN8nCredentialsQueryInput,
  type N8nCredentialType,
} from '@yt-studio/shared';
import { BaseRepository, type PaginatedResult } from './base.repository.js';
import {
  N8nCredentialModel,
  type IN8nCredentialDocument,
} from '../models/n8n-credential.model.js';

export interface CreateN8nCredentialRecord {
  workspaceId: string;
  name: string;
  credentialType: N8nCredentialType;
  n8nCredentialId: string;
  encryptedPayload?: EncryptedToken;
  keyFingerprint?: string;
  createdByUserId?: string;
  lastSyncedAt?: Date;
}

export interface IN8nCredentialRepository {
  createCredential(data: CreateN8nCredentialRecord): Promise<IN8nCredentialDocument>;
  findByIdInWorkspace(
    workspaceId: string,
    credentialId: string,
  ): Promise<IN8nCredentialDocument | null>;
  findByNameInWorkspace(
    workspaceId: string,
    name: string,
  ): Promise<IN8nCredentialDocument | null>;
  listByWorkspace(
    workspaceId: string,
    query?: Partial<ListN8nCredentialsQueryInput>,
  ): Promise<PaginatedResult<IN8nCredentialDocument>>;
  softDeleteInWorkspace(
    workspaceId: string,
    credentialId: string,
  ): Promise<IN8nCredentialDocument | null>;
}

export class N8nCredentialRepository
  extends BaseRepository<IN8nCredentialDocument>
  implements IN8nCredentialRepository
{
  constructor() {
    super(N8nCredentialModel);
  }

  public async createCredential(
    data: CreateN8nCredentialRecord,
  ): Promise<IN8nCredentialDocument> {
    return this.create({
      ...data,
      isDeleted: false,
    });
  }

  public async findByIdInWorkspace(
    workspaceId: string,
    credentialId: string,
  ): Promise<IN8nCredentialDocument | null> {
    return this.model
      .findOne({ _id: credentialId, workspaceId, isDeleted: false })
      .exec();
  }

  public async findByNameInWorkspace(
    workspaceId: string,
    name: string,
  ): Promise<IN8nCredentialDocument | null> {
    return this.model
      .findOne({ workspaceId, name: name.trim(), isDeleted: false })
      .exec();
  }

  public async listByWorkspace(
    workspaceId: string,
    query: Partial<ListN8nCredentialsQueryInput> = {},
  ): Promise<PaginatedResult<IN8nCredentialDocument>> {
    const filter: QueryFilter<IN8nCredentialDocument> = {
      workspaceId,
      isDeleted: false,
    };
    if (query.type) filter.credentialType = query.type;

    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 20));
    const [data, total] = await Promise.all([
      this.model
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .exec(),
      this.model.countDocuments(filter).exec(),
    ]);

    return {
      data,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  public async softDeleteInWorkspace(
    workspaceId: string,
    credentialId: string,
  ): Promise<IN8nCredentialDocument | null> {
    return this.model
      .findOneAndUpdate(
        { _id: credentialId, workspaceId, isDeleted: false },
        { $set: { isDeleted: true, deletedAt: new Date() } },
        { new: true },
      )
      .exec();
  }
}

export const n8nCredentialRepository = new N8nCredentialRepository();
