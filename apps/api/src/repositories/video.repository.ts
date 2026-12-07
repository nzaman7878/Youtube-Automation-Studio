import { type QueryFilter } from 'mongoose';
import {
  VideoPipelineStatus,
  type PrivacyStatus,
  type ResumableUploadState,
  type VideoAssets,
  type VideoMetadata,
  type VideoStatistics,
} from '@yt-studio/shared';
import { BaseRepository, type PaginatedResult } from './base.repository.js';
import { VideoModel, type IVideoDocument, type VideoScriptState } from '../models/video.model.js';

export interface CreateDraftVideoRecord {
  workspaceId: string;
  channelId: string;
  status: VideoPipelineStatus;
  metadata: VideoMetadata;
}

export interface UpdateUploadSessionPatch {
  status?: VideoPipelineStatus;
  youtubeVideoId?: string;
  etag?: string;
  publishedAt?: Date;
  lastSyncedAt?: Date;
  uploadProgressPercent?: number;
  metadata?: VideoMetadata;
  assets?: VideoAssets;
  resumableUpload?: ResumableUploadState;
  script?: VideoScriptState;
}

export interface UpsertSyncedVideoRecord {
  workspaceId: string;
  channelId: string;
  youtubeVideoId: string;
  status: VideoPipelineStatus;
  metadata: VideoMetadata;
  assets: VideoAssets;
  statistics: VideoStatistics;
  publishedAt?: Date;
  etag?: string;
  lastSyncedAt: Date;
}

export interface ListVideosFilter {
  channelId?: string;
  status?: VideoPipelineStatus;
  privacyStatus?: PrivacyStatus;
  search?: string;
  page?: number;
  limit?: number;
}

export interface IVideoRepository {
  findByIdInWorkspace(workspaceId: string, videoId: string): Promise<IVideoDocument | null>;
  findByYouTubeIdInWorkspace(
    workspaceId: string,
    youtubeVideoId: string,
  ): Promise<IVideoDocument | null>;
  listByWorkspace(
    workspaceId: string,
    filter?: ListVideosFilter,
  ): Promise<PaginatedResult<IVideoDocument>>;
  listScheduledByWorkspace(
    workspaceId: string,
    filter?: { channelId?: string; page?: number; limit?: number },
  ): Promise<PaginatedResult<IVideoDocument>>;
  findDueScheduledVideos(
    workspaceId: string,
    asOf: Date,
    channelId?: string,
  ): Promise<IVideoDocument[]>;
  createDraftVideo(data: CreateDraftVideoRecord): Promise<IVideoDocument>;
  updateUploadSessionState(
    workspaceId: string,
    videoId: string,
    patch: UpdateUploadSessionPatch,
  ): Promise<IVideoDocument | null>;
  upsertSyncedVideo(data: UpsertSyncedVideoRecord): Promise<IVideoDocument>;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export class VideoRepository
  extends BaseRepository<IVideoDocument>
  implements IVideoRepository
{
  constructor() {
    super(VideoModel);
  }

  public async findByIdInWorkspace(
    workspaceId: string,
    videoId: string,
  ): Promise<IVideoDocument | null> {
    return this.model.findOne({ _id: videoId, workspaceId, isDeleted: false }).exec();
  }

  public async findByYouTubeIdInWorkspace(
    workspaceId: string,
    youtubeVideoId: string,
  ): Promise<IVideoDocument | null> {
    return this.model.findOne({ workspaceId, youtubeVideoId, isDeleted: false }).exec();
  }

  public async listByWorkspace(
    workspaceId: string,
    filter: ListVideosFilter = {},
  ): Promise<PaginatedResult<IVideoDocument>> {
    const queryFilter: QueryFilter<IVideoDocument> = {
      workspaceId,
      isDeleted: false,
    };

    if (filter.channelId) {
      queryFilter.channelId = filter.channelId;
    }
    if (filter.status) {
      queryFilter.status = filter.status;
    }
    if (filter.privacyStatus) {
      queryFilter['metadata.privacyStatus'] = filter.privacyStatus;
    }
    if (filter.search && filter.search.trim().length > 0) {
      const pattern = new RegExp(escapeRegex(filter.search.trim()), 'i');
      queryFilter['metadata.title'] = pattern;
    }

    return this.findMany(queryFilter, {
      page: filter.page,
      limit: filter.limit,
      sort: { publishedAt: -1, createdAt: -1 },
    });
  }

  public async listScheduledByWorkspace(
    workspaceId: string,
    filter: { channelId?: string; page?: number; limit?: number } = {},
  ): Promise<PaginatedResult<IVideoDocument>> {
    const queryFilter: QueryFilter<IVideoDocument> = {
      workspaceId,
      status: VideoPipelineStatus.SCHEDULED,
      isDeleted: false,
    };

    if (filter.channelId) {
      queryFilter.channelId = filter.channelId;
    }

    return this.findMany(queryFilter, {
      page: filter.page,
      limit: filter.limit,
      sort: { 'metadata.scheduledPublishTime': 1, createdAt: 1 },
    });
  }

  public async findDueScheduledVideos(
    workspaceId: string,
    asOf: Date,
    channelId?: string,
  ): Promise<IVideoDocument[]> {
    const queryFilter: QueryFilter<IVideoDocument> = {
      workspaceId,
      status: VideoPipelineStatus.SCHEDULED,
      isDeleted: false,
      'metadata.scheduledPublishTime': { $lte: asOf },
    };

    if (channelId) {
      queryFilter.channelId = channelId;
    }

    return this.model
      .find(queryFilter)
      .sort({ 'metadata.scheduledPublishTime': 1 })
      .exec();
  }

  public async createDraftVideo(data: CreateDraftVideoRecord): Promise<IVideoDocument> {
    return this.create({
      workspaceId: data.workspaceId,
      channelId: data.channelId,
      status: data.status,
      metadata: data.metadata,
      assets: {},
      statistics: { viewCount: 0, likeCount: 0, commentCount: 0 },
      uploadProgressPercent: 0,
      isDeleted: false,
    });
  }

  public async updateUploadSessionState(
    workspaceId: string,
    videoId: string,
    patch: UpdateUploadSessionPatch,
  ): Promise<IVideoDocument | null> {
    const existing = await this.findByIdInWorkspace(workspaceId, videoId);
    if (!existing) {
      return null;
    }

    if (patch.status !== undefined) existing.status = patch.status;
    if (patch.youtubeVideoId !== undefined) existing.youtubeVideoId = patch.youtubeVideoId;
    if (patch.etag !== undefined) existing.etag = patch.etag;
    if (patch.publishedAt !== undefined) existing.publishedAt = patch.publishedAt;
    if (patch.lastSyncedAt !== undefined) existing.lastSyncedAt = patch.lastSyncedAt;
    if (patch.uploadProgressPercent !== undefined) {
      existing.uploadProgressPercent = patch.uploadProgressPercent;
    }
    if (patch.metadata !== undefined) existing.metadata = patch.metadata;
    if (patch.assets !== undefined) {
      existing.assets = { ...existing.assets, ...patch.assets };
    }
    if (patch.resumableUpload !== undefined) {
      existing.resumableUpload = patch.resumableUpload;
    }
    if (patch.script !== undefined) {
      existing.script = patch.script;
    }

    return existing.save();
  }

  public async upsertSyncedVideo(data: UpsertSyncedVideoRecord): Promise<IVideoDocument> {
    const existing = await this.model
      .findOne({
        channelId: data.channelId,
        youtubeVideoId: data.youtubeVideoId,
        isDeleted: false,
      })
      .exec();

    if (existing) {
      existing.workspaceId = data.workspaceId;
      existing.status = data.status;
      existing.metadata = {
        ...data.metadata,
        playlistIds:
          data.metadata.playlistIds.length > 0
            ? data.metadata.playlistIds
            : existing.metadata.playlistIds,
      };
      existing.assets = {
        ...existing.assets,
        ...data.assets,
      };
      existing.statistics = data.statistics;
      existing.publishedAt = data.publishedAt ?? existing.publishedAt;
      existing.etag = data.etag;
      existing.lastSyncedAt = data.lastSyncedAt;
      existing.uploadProgressPercent = 100;
      return existing.save();
    }

    return this.create({
      workspaceId: data.workspaceId,
      channelId: data.channelId,
      youtubeVideoId: data.youtubeVideoId,
      status: data.status,
      metadata: data.metadata,
      assets: data.assets,
      statistics: data.statistics,
      uploadProgressPercent: 100,
      publishedAt: data.publishedAt,
      etag: data.etag,
      lastSyncedAt: data.lastSyncedAt,
      isDeleted: false,
    });
  }
}

export const videoRepository = new VideoRepository();
