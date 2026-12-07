import { type QueryFilter } from 'mongoose';
import {
  type CompetitorRecentVideo,
  type CompetitorStatus,
  type ListCompetitorsQueryInput,
} from '@yt-studio/shared';
import { BaseRepository, type PaginatedResult } from './base.repository.js';
import {
  CompetitorModel,
  type ICompetitorDocument,
} from '../models/competitor.model.js';

export interface UpsertCompetitorRecord {
  workspaceId: string;
  channelId?: string;
  youtubeChannelId: string;
  title: string;
  handle?: string;
  status: CompetitorStatus;
  nicheTags: string[];
  subscriberCount: number;
  totalViews: number;
  videoCount: number;
  avgViewsPerVideo: number;
  uploadCadencePerWeek: number;
  recentVideos: CompetitorRecentVideo[];
  lastSyncedAt: Date;
}

export interface ICompetitorRepository {
  upsertCompetitor(data: UpsertCompetitorRecord): Promise<ICompetitorDocument>;
  findByIdInWorkspace(
    workspaceId: string,
    competitorId: string,
  ): Promise<ICompetitorDocument | null>;
  listByWorkspace(
    workspaceId: string,
    query?: Partial<ListCompetitorsQueryInput>,
  ): Promise<PaginatedResult<ICompetitorDocument>>;
  saveCompetitor(doc: ICompetitorDocument): Promise<ICompetitorDocument>;
  softDeleteInWorkspace(
    workspaceId: string,
    competitorId: string,
  ): Promise<ICompetitorDocument | null>;
}

export class CompetitorRepository
  extends BaseRepository<ICompetitorDocument>
  implements ICompetitorRepository
{
  constructor() {
    super(CompetitorModel);
  }

  public async upsertCompetitor(
    data: UpsertCompetitorRecord,
  ): Promise<ICompetitorDocument> {
    const existing = await this.model
      .findOne({
        workspaceId: data.workspaceId,
        youtubeChannelId: data.youtubeChannelId,
        isDeleted: false,
      })
      .exec();

    if (existing) {
      existing.title = data.title;
      if (data.handle !== undefined) existing.handle = data.handle;
      if (data.channelId !== undefined) existing.channelId = data.channelId;
      existing.nicheTags = data.nicheTags;
      existing.subscriberCount = data.subscriberCount;
      existing.totalViews = data.totalViews;
      existing.videoCount = data.videoCount;
      existing.avgViewsPerVideo = data.avgViewsPerVideo;
      existing.uploadCadencePerWeek = data.uploadCadencePerWeek;
      existing.recentVideos = data.recentVideos;
      existing.lastSyncedAt = data.lastSyncedAt;
      return existing.save();
    }

    return this.create({
      ...data,
      isDeleted: false,
    });
  }

  public async findByIdInWorkspace(
    workspaceId: string,
    competitorId: string,
  ): Promise<ICompetitorDocument | null> {
    return this.model
      .findOne({ _id: competitorId, workspaceId, isDeleted: false })
      .exec();
  }

  public async listByWorkspace(
    workspaceId: string,
    query: Partial<ListCompetitorsQueryInput> = {},
  ): Promise<PaginatedResult<ICompetitorDocument>> {
    const filter: QueryFilter<ICompetitorDocument> = {
      workspaceId,
      isDeleted: false,
    };

    if (query.channelId) filter.channelId = query.channelId;
    if (query.status) filter.status = query.status;
    if (query.nicheTag) filter.nicheTags = query.nicheTag;
    if (query.search?.trim()) {
      const regex = { $regex: query.search.trim(), $options: 'i' };
      filter.$or = [{ title: regex }, { handle: regex }, { nicheTags: regex }];
    }

    return this.findMany(filter, {
      page: query.page,
      limit: query.limit ?? 24,
      sort: { subscriberCount: -1, createdAt: -1 },
    });
  }

  public async saveCompetitor(
    doc: ICompetitorDocument,
  ): Promise<ICompetitorDocument> {
    return doc.save();
  }

  public async softDeleteInWorkspace(
    workspaceId: string,
    competitorId: string,
  ): Promise<ICompetitorDocument | null> {
    return this.model
      .findOneAndUpdate(
        { _id: competitorId, workspaceId, isDeleted: false },
        { $set: { isDeleted: true, deletedAt: new Date() } },
        { new: true },
      )
      .exec();
  }
}

export const competitorRepository = new CompetitorRepository();
