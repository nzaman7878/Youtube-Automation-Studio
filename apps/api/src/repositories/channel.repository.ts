import { type ChannelMetadata, type ChannelQuotaBudget } from '@yt-studio/shared';
import { BaseRepository } from './base.repository.js';
import {
  ChannelModel,
  type ChannelSyncStatus,
  type IChannelCredentials,
  type IChannelDocument,
} from '../models/channel.model.js';

export interface UpsertConnectedChannelRecord {
  workspaceId: string;
  youtubeChannelId: string;
  uploadsPlaylistId?: string;
  metadata: ChannelMetadata;
  quotaBudget: ChannelQuotaBudget;
  credentials: IChannelCredentials;
  syncStatus?: ChannelSyncStatus;
}

export interface IChannelRepository {
  findById(id: string): Promise<IChannelDocument | null>;
  findByIdWithCredentials(id: string): Promise<IChannelDocument | null>;
  findByWorkspaceAndYoutubeId(
    workspaceId: string,
    youtubeChannelId: string,
    includeCredentials?: boolean,
  ): Promise<IChannelDocument | null>;
  listByWorkspace(workspaceId: string): Promise<IChannelDocument[]>;
  upsertConnectedChannel(data: UpsertConnectedChannelRecord): Promise<IChannelDocument>;
}

export class ChannelRepository
  extends BaseRepository<IChannelDocument>
  implements IChannelRepository
{
  constructor() {
    super(ChannelModel);
  }

  public async findByIdWithCredentials(id: string): Promise<IChannelDocument | null> {
    return this.model.findOne({ _id: id, isDeleted: false }).select('+credentials').exec();
  }

  public async findByWorkspaceAndYoutubeId(
    workspaceId: string,
    youtubeChannelId: string,
    includeCredentials = false,
  ): Promise<IChannelDocument | null> {
    const query = this.model.findOne({
      workspaceId,
      youtubeChannelId,
      isDeleted: false,
    });
    if (includeCredentials) {
      query.select('+credentials');
    }
    return query.exec();
  }

  public async listByWorkspace(workspaceId: string): Promise<IChannelDocument[]> {
    return this.model.find({ workspaceId, isDeleted: false }).sort({ createdAt: -1 }).exec();
  }

  public async upsertConnectedChannel(
    data: UpsertConnectedChannelRecord,
  ): Promise<IChannelDocument> {
    const existing = await this.findByWorkspaceAndYoutubeId(
      data.workspaceId,
      data.youtubeChannelId,
      true,
    );

    if (existing) {
      existing.metadata = data.metadata;
      existing.uploadsPlaylistId = data.uploadsPlaylistId;
      existing.credentials = data.credentials;
      existing.isActive = true;
      existing.syncStatus = data.syncStatus ?? 'IDLE';
      existing.lastSyncedAt = new Date();
      return existing.save();
    }

    return this.create({
      workspaceId: data.workspaceId,
      youtubeChannelId: data.youtubeChannelId,
      uploadsPlaylistId: data.uploadsPlaylistId,
      metadata: data.metadata,
      quotaBudget: data.quotaBudget,
      credentials: data.credentials,
      syncStatus: data.syncStatus ?? 'IDLE',
      lastSyncedAt: new Date(),
      isActive: true,
    });
  }
}

export const channelRepository = new ChannelRepository();
