import { type QueryFilter } from 'mongoose';
import {
  type CommentAuthor,
  type CommentCategory,
  type CommentDraftReply,
  type ListCommentsQueryInput,
  type ModerationStatus,
} from '@yt-studio/shared';
import { BaseRepository, type PaginatedResult } from './base.repository.js';
import { CommentModel, type ICommentDocument } from '../models/comment.model.js';

export interface CreateCommentRecord {
  workspaceId: string;
  channelId: string;
  videoId?: string;
  youtubeCommentId: string;
  parentYoutubeCommentId?: string;
  text: string;
  author: CommentAuthor;
  likeCount: number;
  category: CommentCategory;
  sentimentScore: number;
  moderationStatus: ModerationStatus;
  publishedAt: Date;
}

export interface UpdateCommentModerationPatch {
  moderationStatus: ModerationStatus;
  category?: CommentCategory;
  moderationNote?: string;
}

export interface ICommentRepository {
  upsertComment(data: CreateCommentRecord): Promise<ICommentDocument>;
  findByIdInWorkspace(
    workspaceId: string,
    commentId: string,
  ): Promise<ICommentDocument | null>;
  listByWorkspace(
    workspaceId: string,
    query?: Partial<ListCommentsQueryInput>,
  ): Promise<PaginatedResult<ICommentDocument>>;
  updateModeration(
    workspaceId: string,
    commentId: string,
    patch: UpdateCommentModerationPatch,
  ): Promise<ICommentDocument | null>;
  updateReply(
    workspaceId: string,
    commentId: string,
    draftReply: CommentDraftReply,
    moderationStatus: ModerationStatus,
  ): Promise<ICommentDocument | null>;
}

export class CommentRepository
  extends BaseRepository<ICommentDocument>
  implements ICommentRepository
{
  constructor() {
    super(CommentModel);
  }

  public async upsertComment(data: CreateCommentRecord): Promise<ICommentDocument> {
    const existing = await this.model
      .findOne({
        workspaceId: data.workspaceId,
        youtubeCommentId: data.youtubeCommentId,
        isDeleted: false,
      })
      .exec();

    if (existing) {
      existing.text = data.text;
      existing.author = data.author;
      existing.likeCount = data.likeCount;
      existing.category = data.category;
      existing.sentimentScore = data.sentimentScore;
      return existing.save();
    }

    return this.create({
      ...data,
      isDeleted: false,
    });
  }

  public async findByIdInWorkspace(
    workspaceId: string,
    commentId: string,
  ): Promise<ICommentDocument | null> {
    return this.model
      .findOne({ _id: commentId, workspaceId, isDeleted: false })
      .exec();
  }

  public async listByWorkspace(
    workspaceId: string,
    query: Partial<ListCommentsQueryInput> = {},
  ): Promise<PaginatedResult<ICommentDocument>> {
    const filter: QueryFilter<ICommentDocument> = {
      workspaceId,
      isDeleted: false,
    };

    if (query.channelId) filter.channelId = query.channelId;
    if (query.videoId) filter.videoId = query.videoId;
    if (query.moderationStatus) filter.moderationStatus = query.moderationStatus;
    if (query.category) filter.category = query.category;
    if (query.search?.trim()) {
      const regex = { $regex: query.search.trim(), $options: 'i' };
      filter.$or = [{ text: regex }, { 'author.displayName': regex }];
    }

    return this.findMany(filter, {
      page: query.page,
      limit: query.limit ?? 24,
      sort: { publishedAt: -1, createdAt: -1 },
    });
  }

  public async updateModeration(
    workspaceId: string,
    commentId: string,
    patch: UpdateCommentModerationPatch,
  ): Promise<ICommentDocument | null> {
    const setFields: Record<string, unknown> = {
      moderationStatus: patch.moderationStatus,
    };
    if (patch.category !== undefined) setFields['category'] = patch.category;
    if (patch.moderationNote !== undefined) {
      setFields['moderationNote'] = patch.moderationNote;
    }

    return this.model
      .findOneAndUpdate(
        { _id: commentId, workspaceId, isDeleted: false },
        { $set: setFields },
        { new: true },
      )
      .exec();
  }

  public async updateReply(
    workspaceId: string,
    commentId: string,
    draftReply: CommentDraftReply,
    moderationStatus: ModerationStatus,
  ): Promise<ICommentDocument | null> {
    return this.model
      .findOneAndUpdate(
        { _id: commentId, workspaceId, isDeleted: false },
        { $set: { draftReply, moderationStatus } },
        { new: true },
      )
      .exec();
  }
}

export const commentRepository = new CommentRepository();
