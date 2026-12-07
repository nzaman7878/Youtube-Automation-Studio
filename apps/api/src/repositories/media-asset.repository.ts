import { type QueryFilter } from 'mongoose';
import {
  type ListMediaAssetsQueryInput,
  type MediaAssetKind,
} from '@yt-studio/shared';
import { BaseRepository, type PaginatedResult } from './base.repository.js';
import {
  MediaAssetModel,
  type IMediaAssetDocument,
} from '../models/media-asset.model.js';

export interface CreateMediaAssetRecord {
  workspaceId: string;
  channelId?: string;
  videoId?: string;
  kind: MediaAssetKind;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  storageKey: string;
  publicUrl?: string;
  width?: number;
  height?: number;
  durationSeconds?: number;
  tags: string[];
  createdByUserId?: string;
}

export interface IMediaAssetRepository {
  createAsset(data: CreateMediaAssetRecord): Promise<IMediaAssetDocument>;
  findByIdInWorkspace(
    workspaceId: string,
    assetId: string,
  ): Promise<IMediaAssetDocument | null>;
  listByWorkspace(
    workspaceId: string,
    query?: Partial<ListMediaAssetsQueryInput>,
  ): Promise<PaginatedResult<IMediaAssetDocument>>;
  updateVideoAttachment(
    workspaceId: string,
    assetId: string,
    videoId: string,
  ): Promise<IMediaAssetDocument | null>;
  softDeleteInWorkspace(
    workspaceId: string,
    assetId: string,
  ): Promise<IMediaAssetDocument | null>;
}

export class MediaAssetRepository
  extends BaseRepository<IMediaAssetDocument>
  implements IMediaAssetRepository
{
  constructor() {
    super(MediaAssetModel);
  }

  public async createAsset(
    data: CreateMediaAssetRecord,
  ): Promise<IMediaAssetDocument> {
    return this.create({
      ...data,
      isDeleted: false,
    });
  }

  public async findByIdInWorkspace(
    workspaceId: string,
    assetId: string,
  ): Promise<IMediaAssetDocument | null> {
    return this.model
      .findOne({ _id: assetId, workspaceId, isDeleted: false })
      .exec();
  }

  public async listByWorkspace(
    workspaceId: string,
    query: Partial<ListMediaAssetsQueryInput> = {},
  ): Promise<PaginatedResult<IMediaAssetDocument>> {
    const filter: QueryFilter<IMediaAssetDocument> = {
      workspaceId,
      isDeleted: false,
    };

    if (query.channelId) filter.channelId = query.channelId;
    if (query.videoId) filter.videoId = query.videoId;
    if (query.kind) filter.kind = query.kind;
    if (query.search?.trim()) {
      const regex = { $regex: query.search.trim(), $options: 'i' };
      filter.$or = [{ filename: regex }, { storageKey: regex }];
    }

    return this.findMany(filter, {
      page: query.page,
      limit: query.limit ?? 24,
      sort: { createdAt: -1 },
    });
  }

  public async updateVideoAttachment(
    workspaceId: string,
    assetId: string,
    videoId: string,
  ): Promise<IMediaAssetDocument | null> {
    return this.model
      .findOneAndUpdate(
        { _id: assetId, workspaceId, isDeleted: false },
        { $set: { videoId } },
        { new: true },
      )
      .exec();
  }

  public async softDeleteInWorkspace(
    workspaceId: string,
    assetId: string,
  ): Promise<IMediaAssetDocument | null> {
    return this.model
      .findOneAndUpdate(
        { _id: assetId, workspaceId, isDeleted: false },
        { $set: { isDeleted: true, deletedAt: new Date() } },
        { new: true },
      )
      .exec();
  }
}

export const mediaAssetRepository = new MediaAssetRepository();
