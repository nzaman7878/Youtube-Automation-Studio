import crypto from 'node:crypto';
import {
  AuditAction,
  AuditTarget,
  CommentCategory,
  ModerationStatus,
  type CommentDraftReply,
  type CreateOrIngestCommentInput,
  type ListCommentsQueryInput,
  type ModerateCommentInput,
  type SaveCommentReplyInput,
} from '@yt-studio/shared';
import { BadRequestError, NotFoundError } from '../errors/app-error.js';
import {
  channelRepository,
  type IChannelRepository,
} from '../repositories/channel.repository.js';
import {
  commentRepository,
  type ICommentRepository,
} from '../repositories/comment.repository.js';
import {
  videoRepository,
  type IVideoRepository,
} from '../repositories/video.repository.js';
import { auditService, type IAuditService } from './audit.service.js';
import { type WorkspaceAuditContext } from './workspace.service.js';

export interface CommentInboxSummary {
  total: number;
  byStatus: Record<ModerationStatus, number>;
  byCategory: Record<CommentCategory, number>;
}

export interface ListCommentsResult {
  comments: Record<string, unknown>[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  summary: CommentInboxSummary;
}

function serializeDocument<T extends { toJSON?: () => unknown }>(doc: T): Record<string, unknown> {
  return (typeof doc.toJSON === 'function' ? doc.toJSON() : doc) as Record<string, unknown>;
}

function createEmptyStatusCounts(): Record<ModerationStatus, number> {
  return {
    [ModerationStatus.PENDING_APPROVAL]: 0,
    [ModerationStatus.APPROVED]: 0,
    [ModerationStatus.REJECTED]: 0,
    [ModerationStatus.REPLIED]: 0,
  };
}

function createEmptyCategoryCounts(): Record<CommentCategory, number> {
  return {
    [CommentCategory.PRAISE]: 0,
    [CommentCategory.QUESTION]: 0,
    [CommentCategory.IDEA]: 0,
    [CommentCategory.CRITIQUE]: 0,
    [CommentCategory.SPAM]: 0,
    [CommentCategory.ABUSE]: 0,
  };
}

export class CommentService {
  private readonly comments: ICommentRepository;
  private readonly channels: IChannelRepository;
  private readonly videos: IVideoRepository;
  private readonly audit: IAuditService;

  constructor(deps?: {
    commentRepo?: ICommentRepository;
    channelRepo?: IChannelRepository;
    videoRepo?: IVideoRepository;
    audit?: IAuditService;
  }) {
    this.comments = deps?.commentRepo ?? commentRepository;
    this.channels = deps?.channelRepo ?? channelRepository;
    this.videos = deps?.videoRepo ?? videoRepository;
    this.audit = deps?.audit ?? auditService;
  }

  public async ingestComment(
    workspaceId: string,
    input: CreateOrIngestCommentInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<{ comment: Record<string, unknown> }> {
    const channel = await this.channels.findByIdInWorkspace(workspaceId, input.channelId);
    if (!channel) {
      throw new NotFoundError('Channel not found in workspace');
    }

    if (input.videoId) {
      const video = await this.videos.findByIdInWorkspace(workspaceId, input.videoId);
      if (!video) {
        throw new NotFoundError('Video not found in workspace');
      }
    }

    const saved = await this.comments.upsertComment({
      workspaceId,
      channelId: input.channelId,
      ...(input.videoId ? { videoId: input.videoId } : {}),
      youtubeCommentId: input.youtubeCommentId,
      ...(input.parentYoutubeCommentId
        ? { parentYoutubeCommentId: input.parentYoutubeCommentId }
        : {}),
      text: input.text,
      author: input.author,
      likeCount: input.likeCount ?? 0,
      category: input.category ?? CommentCategory.QUESTION,
      sentimentScore: input.sentimentScore ?? 0,
      moderationStatus: input.moderationStatus ?? ModerationStatus.PENDING_APPROVAL,
      publishedAt: input.publishedAt ?? new Date(),
    });

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.CREATE,
      targetType: AuditTarget.COMMENT,
      targetId: String(saved._id),
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      newState: {
        youtubeCommentId: saved.youtubeCommentId,
        category: saved.category,
        moderationStatus: saved.moderationStatus,
      },
      metadata: { event: 'COMMENT_INGESTED' },
    });

    return { comment: serializeDocument(saved) };
  }

  public async listComments(
    workspaceId: string,
    query: ListCommentsQueryInput,
  ): Promise<ListCommentsResult> {
    const [pageResult, summarySource] = await Promise.all([
      this.comments.listByWorkspace(workspaceId, query),
      this.comments.listByWorkspace(workspaceId, {
        ...(query.channelId ? { channelId: query.channelId } : {}),
        ...(query.videoId ? { videoId: query.videoId } : {}),
        page: 1,
        limit: 100,
      }),
    ]);

    const byStatus = createEmptyStatusCounts();
    const byCategory = createEmptyCategoryCounts();

    for (const item of summarySource.data) {
      if (byStatus[item.moderationStatus] !== undefined) {
        byStatus[item.moderationStatus] += 1;
      }
      if (byCategory[item.category] !== undefined) {
        byCategory[item.category] += 1;
      }
    }

    return {
      comments: pageResult.data.map((doc) => serializeDocument(doc)),
      total: pageResult.total,
      page: pageResult.page,
      limit: pageResult.limit,
      totalPages: pageResult.totalPages,
      summary: {
        total: summarySource.total,
        byStatus,
        byCategory,
      },
    };
  }

  public async moderateComment(
    workspaceId: string,
    commentId: string,
    input: ModerateCommentInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<{ comment: Record<string, unknown> }> {
    const existing = await this.comments.findByIdInWorkspace(workspaceId, commentId);
    if (!existing) {
      throw new NotFoundError('Comment not found in workspace');
    }

    const nextStatus =
      input.decision === 'APPROVE'
        ? ModerationStatus.APPROVED
        : ModerationStatus.REJECTED;

    const updated =
      (await this.comments.updateModeration(workspaceId, commentId, {
        moderationStatus: nextStatus,
        ...(input.category ? { category: input.category } : {}),
        ...(input.note ? { moderationNote: input.note } : {}),
      })) ?? existing;

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: input.decision === 'APPROVE' ? AuditAction.APPROVE : AuditAction.REJECT,
      targetType: AuditTarget.COMMENT,
      targetId: commentId,
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      previousState: {
        moderationStatus: existing.moderationStatus,
        category: existing.category,
      },
      newState: {
        moderationStatus: updated.moderationStatus,
        category: updated.category,
      },
      metadata: {
        event: 'COMMENT_MODERATED',
        decision: input.decision,
      },
    });

    return { comment: serializeDocument(updated) };
  }

  public async saveOrPublishReply(
    workspaceId: string,
    commentId: string,
    input: SaveCommentReplyInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<{ comment: Record<string, unknown>; publishedToYouTube: boolean }> {
    const existing = await this.comments.findByIdInWorkspace(workspaceId, commentId);
    if (!existing) {
      throw new NotFoundError('Comment not found in workspace');
    }

    if (existing.moderationStatus === ModerationStatus.REJECTED) {
      throw new BadRequestError('Cannot reply to a rejected comment');
    }

    const now = new Date();
    const published = Boolean(input.publishNow);
    const draftReply: CommentDraftReply = {
      replyText: input.replyText.trim(),
      generatedByAgent: input.generatedByAgent?.trim() || 'human',
      generatedAt: now,
      ...(auditContext?.actorUserId ? { approvedByUserId: auditContext.actorUserId } : {}),
      ...(published ? { approvedAt: now, youtubeReplyId: `yt-reply-${crypto.randomUUID().slice(0, 8)}` } : {}),
      publishedToYouTube: published,
    };

    const nextStatus = published
      ? ModerationStatus.REPLIED
      : ModerationStatus.APPROVED;

    const updated =
      (await this.comments.updateReply(workspaceId, commentId, draftReply, nextStatus)) ??
      existing;

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: published ? AuditAction.PUBLISH : AuditAction.UPDATE,
      targetType: AuditTarget.COMMENT,
      targetId: commentId,
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      newState: {
        moderationStatus: updated.moderationStatus,
        publishedToYouTube: published,
      },
      metadata: {
        event: published ? 'COMMENT_REPLY_PUBLISHED' : 'COMMENT_REPLY_SAVED',
      },
    });

    return {
      comment: serializeDocument(updated),
      publishedToYouTube: published,
    };
  }
}

export const commentService = new CommentService();
