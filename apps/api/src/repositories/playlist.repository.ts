import { type QueryFilter } from 'mongoose';
import { type PlaylistItemEntry, type PrivacyStatus } from '@yt-studio/shared';
import { BaseRepository, type PaginatedResult } from './base.repository.js';
import { PlaylistModel, type IPlaylistDocument } from '../models/playlist.model.js';

export interface UpsertPlaylistRecord {
  workspaceId: string;
  channelId: string;
  youtubePlaylistId: string;
  title: string;
  description: string;
  privacyStatus: PrivacyStatus;
  itemCount: number;
  thumbnailUrl?: string;
  items?: PlaylistItemEntry[];
  publishedAt?: Date;
  etag?: string;
  lastSyncedAt: Date;
}

export interface ListPlaylistsFilter {
  channelId?: string;
  privacyStatus?: PrivacyStatus;
  search?: string;
  page?: number;
  limit?: number;
}

export interface UpdatePlaylistPatch {
  title?: string;
  description?: string;
  privacyStatus?: PrivacyStatus;
  itemCount?: number;
  thumbnailUrl?: string;
  items?: PlaylistItemEntry[];
  etag?: string;
  lastSyncedAt?: Date;
}

export interface IPlaylistRepository {
  findByIdInWorkspace(workspaceId: string, playlistId: string): Promise<IPlaylistDocument | null>;
  findByYouTubeIdInWorkspace(
    workspaceId: string,
    youtubePlaylistId: string,
  ): Promise<IPlaylistDocument | null>;
  listByWorkspace(
    workspaceId: string,
    filter?: ListPlaylistsFilter,
  ): Promise<PaginatedResult<IPlaylistDocument>>;
  upsertPlaylist(data: UpsertPlaylistRecord): Promise<IPlaylistDocument>;
  updatePlaylistInWorkspace(
    workspaceId: string,
    playlistId: string,
    patch: UpdatePlaylistPatch,
  ): Promise<IPlaylistDocument | null>;
  softDeleteInWorkspace(workspaceId: string, playlistId: string): Promise<IPlaylistDocument | null>;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export class PlaylistRepository
  extends BaseRepository<IPlaylistDocument>
  implements IPlaylistRepository
{
  constructor() {
    super(PlaylistModel);
  }

  public async findByIdInWorkspace(
    workspaceId: string,
    playlistId: string,
  ): Promise<IPlaylistDocument | null> {
    return this.model.findOne({ _id: playlistId, workspaceId, isDeleted: false }).exec();
  }

  public async findByYouTubeIdInWorkspace(
    workspaceId: string,
    youtubePlaylistId: string,
  ): Promise<IPlaylistDocument | null> {
    return this.model.findOne({ workspaceId, youtubePlaylistId, isDeleted: false }).exec();
  }

  public async listByWorkspace(
    workspaceId: string,
    filter: ListPlaylistsFilter = {},
  ): Promise<PaginatedResult<IPlaylistDocument>> {
    const queryFilter: QueryFilter<IPlaylistDocument> = {
      workspaceId,
      isDeleted: false,
    };

    if (filter.channelId) {
      queryFilter.channelId = filter.channelId;
    }
    if (filter.privacyStatus) {
      queryFilter.privacyStatus = filter.privacyStatus;
    }
    if (filter.search && filter.search.trim().length > 0) {
      queryFilter.title = new RegExp(escapeRegex(filter.search.trim()), 'i');
    }

    return this.findMany(queryFilter, {
      page: filter.page,
      limit: filter.limit,
      sort: { publishedAt: -1, createdAt: -1 },
    });
  }

  public async upsertPlaylist(data: UpsertPlaylistRecord): Promise<IPlaylistDocument> {
    const existing = await this.model
      .findOne({
        channelId: data.channelId,
        youtubePlaylistId: data.youtubePlaylistId,
        isDeleted: false,
      })
      .exec();

    if (existing) {
      existing.workspaceId = data.workspaceId;
      existing.title = data.title;
      existing.description = data.description;
      existing.privacyStatus = data.privacyStatus;
      existing.itemCount = data.itemCount;
      if (data.thumbnailUrl !== undefined) {
        existing.thumbnailUrl = data.thumbnailUrl;
      }
      if (data.items !== undefined) {
        existing.items = data.items;
      }
      if (data.publishedAt !== undefined) {
        existing.publishedAt = data.publishedAt;
      }
      existing.etag = data.etag;
      existing.lastSyncedAt = data.lastSyncedAt;
      return existing.save();
    }

    return this.create({
      workspaceId: data.workspaceId,
      channelId: data.channelId,
      youtubePlaylistId: data.youtubePlaylistId,
      title: data.title,
      description: data.description,
      privacyStatus: data.privacyStatus,
      itemCount: data.itemCount,
      thumbnailUrl: data.thumbnailUrl,
      items: data.items ?? [],
      publishedAt: data.publishedAt,
      etag: data.etag,
      lastSyncedAt: data.lastSyncedAt,
      isDeleted: false,
    });
  }

  public async updatePlaylistInWorkspace(
    workspaceId: string,
    playlistId: string,
    patch: UpdatePlaylistPatch,
  ): Promise<IPlaylistDocument | null> {
    const existing = await this.findByIdInWorkspace(workspaceId, playlistId);
    if (!existing) {
      return null;
    }

    if (patch.title !== undefined) existing.title = patch.title;
    if (patch.description !== undefined) existing.description = patch.description;
    if (patch.privacyStatus !== undefined) existing.privacyStatus = patch.privacyStatus;
    if (patch.itemCount !== undefined) existing.itemCount = patch.itemCount;
    if (patch.thumbnailUrl !== undefined) existing.thumbnailUrl = patch.thumbnailUrl;
    if (patch.items !== undefined) existing.items = patch.items;
    if (patch.etag !== undefined) existing.etag = patch.etag;
    if (patch.lastSyncedAt !== undefined) existing.lastSyncedAt = patch.lastSyncedAt;

    return existing.save();
  }

  public async softDeleteInWorkspace(
    workspaceId: string,
    playlistId: string,
  ): Promise<IPlaylistDocument | null> {
    const existing = await this.findByIdInWorkspace(workspaceId, playlistId);
    if (!existing) {
      return null;
    }
    existing.isDeleted = true;
    existing.deletedAt = new Date();
    return existing.save();
  }
}

export const playlistRepository = new PlaylistRepository();
