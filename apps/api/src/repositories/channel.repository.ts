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
  isDefault?: boolean;
}

export interface ChannelSettingsPatch {
  isActive?: boolean;
  defaultLanguage?: string;
  allocatedDailyUnits?: number;
}

export interface ChannelSyncStatePatch {
  syncStatus: ChannelSyncStatus;
  lastSyncedAt?: Date;
  uploadsPlaylistId?: string;
  metadata?: ChannelMetadata;
}

export interface IChannelRepository {
  findById(id: string): Promise<IChannelDocument | null>;
  findByIdInWorkspace(workspaceId: string, channelId: string): Promise<IChannelDocument | null>;
  findByIdInWorkspaceWithCredentials(
    workspaceId: string,
    channelId: string,
  ): Promise<IChannelDocument | null>;
  findByIdWithCredentials(id: string): Promise<IChannelDocument | null>;
  findByWorkspaceAndYoutubeId(
    workspaceId: string,
    youtubeChannelId: string,
    includeCredentials?: boolean,
  ): Promise<IChannelDocument | null>;
  listByWorkspace(workspaceId: string, includeInactive?: boolean): Promise<IChannelDocument[]>;
  upsertConnectedChannel(data: UpsertConnectedChannelRecord): Promise<IChannelDocument>;
  updateChannelSettings(
    workspaceId: string,
    channelId: string,
    patch: ChannelSettingsPatch,
  ): Promise<IChannelDocument | null>;
  updateChannelCredentials(
    workspaceId: string,
    channelId: string,
    credentials: IChannelCredentials,
    syncStatus?: ChannelSyncStatus,
  ): Promise<IChannelDocument | null>;
  markChannelAuthError(
    workspaceId: string,
    channelId: string,
    isActive?: boolean,
  ): Promise<IChannelDocument | null>;
  updateSyncState(
    workspaceId: string,
    channelId: string,
    patch: ChannelSyncStatePatch,
  ): Promise<IChannelDocument | null>;
  setDefaultChannel(workspaceId: string, channelId: string): Promise<IChannelDocument | null>;
  softDeleteChannel(workspaceId: string, channelId: string): Promise<IChannelDocument | null>;
}

export class ChannelRepository
  extends BaseRepository<IChannelDocument>
  implements IChannelRepository
{
  constructor() {
    super(ChannelModel);
  }

  public async findByIdInWorkspace(
    workspaceId: string,
    channelId: string,
  ): Promise<IChannelDocument | null> {
    return this.model.findOne({ _id: channelId, workspaceId, isDeleted: false }).exec();
  }

  public async findByIdInWorkspaceWithCredentials(
    workspaceId: string,
    channelId: string,
  ): Promise<IChannelDocument | null> {
    return this.model
      .findOne({ _id: channelId, workspaceId, isDeleted: false })
      .select('+credentials')
      .exec();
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

  public async listByWorkspace(
    workspaceId: string,
    includeInactive = true,
  ): Promise<IChannelDocument[]> {
    const filter: Record<string, unknown> = { workspaceId, isDeleted: false };
    if (!includeInactive) {
      filter['isActive'] = true;
    }
    return this.model.find(filter).sort({ isDefault: -1, createdAt: -1 }).exec();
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
      if (data.isDefault !== undefined) {
        existing.isDefault = data.isDefault;
      }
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
      isDefault: data.isDefault ?? false,
    });
  }

  public async updateChannelSettings(
    workspaceId: string,
    channelId: string,
    patch: ChannelSettingsPatch,
  ): Promise<IChannelDocument | null> {
    const channel = await this.findByIdInWorkspace(workspaceId, channelId);
    if (!channel) return null;

    if (patch.isActive !== undefined) channel.isActive = patch.isActive;
    if (patch.defaultLanguage !== undefined) channel.metadata.defaultLanguage = patch.defaultLanguage;
    if (patch.allocatedDailyUnits !== undefined) {
      channel.quotaBudget.allocatedDailyUnits = patch.allocatedDailyUnits;
    }

    return channel.save();
  }

  public async updateChannelCredentials(
    workspaceId: string,
    channelId: string,
    credentials: IChannelCredentials,
    syncStatus: ChannelSyncStatus = 'IDLE',
  ): Promise<IChannelDocument | null> {
    const channel = await this.findByIdInWorkspaceWithCredentials(workspaceId, channelId);
    if (!channel) return null;

    channel.credentials = credentials;
    channel.syncStatus = syncStatus;
    return channel.save();
  }

  public async markChannelAuthError(
    workspaceId: string,
    channelId: string,
    isActive = false,
  ): Promise<IChannelDocument | null> {
    const channel = await this.findByIdInWorkspace(workspaceId, channelId);
    if (!channel) return null;

    channel.syncStatus = 'ERROR';
    channel.isActive = isActive;
    return channel.save();
  }

  public async updateSyncState(
    workspaceId: string,
    channelId: string,
    patch: ChannelSyncStatePatch,
  ): Promise<IChannelDocument | null> {
    const channel = await this.findByIdInWorkspace(workspaceId, channelId);
    if (!channel) return null;

    channel.syncStatus = patch.syncStatus;
    if (patch.lastSyncedAt !== undefined) channel.lastSyncedAt = patch.lastSyncedAt;
    if (patch.uploadsPlaylistId !== undefined) {
      channel.uploadsPlaylistId = patch.uploadsPlaylistId;
    }
    if (patch.metadata !== undefined) {
      channel.metadata = patch.metadata;
    }
    return channel.save();
  }

  public async setDefaultChannel(
    workspaceId: string,
    channelId: string,
  ): Promise<IChannelDocument | null> {
    const target = await this.findByIdInWorkspace(workspaceId, channelId);
    if (!target) return null;

    await this.model
      .updateMany({ workspaceId, isDeleted: false }, { $set: { isDefault: false } })
      .exec();

    target.isDefault = true;
    return target.save();
  }

  public async softDeleteChannel(
    workspaceId: string,
    channelId: string,
  ): Promise<IChannelDocument | null> {
    const target = await this.findByIdInWorkspace(workspaceId, channelId);
    if (!target) return null;

    target.isActive = false;
    target.isDefault = false;
    await target.softDelete();
    return target;
  }
}

export const channelRepository = new ChannelRepository();
