import {
  AuditAction,
  AuditTarget,
  computeCompetitorVideoVelocity,
  type CompetitorRecentVideo,
  type CreateCompetitorInput,
  type ListCompetitorsQueryInput,
  type SyncCompetitorInput,
} from '@yt-studio/shared';
import { NotFoundError } from '../errors/app-error.js';
import { type ICompetitorDocument } from '../models/competitor.model.js';
import {
  channelRepository,
  type IChannelRepository,
} from '../repositories/channel.repository.js';
import {
  competitorRepository,
  type ICompetitorRepository,
} from '../repositories/competitor.repository.js';
import { auditService, type IAuditService } from './audit.service.js';
import { type WorkspaceAuditContext } from './workspace.service.js';

export interface CompetitorOutlierVideo extends CompetitorRecentVideo {
  competitorId: string;
  competitorTitle: string;
}

export interface ListCompetitorsResult {
  competitors: Record<string, unknown>[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  summary: {
    totalTracked: number;
    avgSubscribers: number;
    avgUploadCadencePerWeek: number;
    topOutlierVideos: CompetitorOutlierVideo[];
  };
}

function serializeDocument<T extends { toJSON?: () => unknown }>(doc: T): Record<string, unknown> {
  return (typeof doc.toJSON === 'function' ? doc.toJSON() : doc) as Record<string, unknown>;
}

function normalizeRecentVideo(
  raw: CompetitorRecentVideo & { toObject?: () => CompetitorRecentVideo },
  now: Date,
): CompetitorRecentVideo {
  const plain = typeof raw.toObject === 'function' ? raw.toObject() : raw;
  const computedVph =
    plain.viewsPerHour > 0
      ? plain.viewsPerHour
      : computeCompetitorVideoVelocity({
          views: plain.views,
          publishedAt: plain.publishedAt,
          now,
        });

  return {
    youtubeVideoId: plain.youtubeVideoId,
    title: plain.title,
    publishedAt: plain.publishedAt,
    views: plain.views,
    likes: plain.likes ?? 0,
    comments: plain.comments ?? 0,
    durationSeconds: plain.durationSeconds ?? 480,
    viewsPerHour: computedVph,
  };
}

export class CompetitorService {
  private readonly competitors: ICompetitorRepository;
  private readonly channels: IChannelRepository;
  private readonly audit: IAuditService;
  private readonly nowProvider: () => Date;

  constructor(deps?: {
    competitorRepo?: ICompetitorRepository;
    channelRepo?: IChannelRepository;
    audit?: IAuditService;
    nowProvider?: () => Date;
  }) {
    this.competitors = deps?.competitorRepo ?? competitorRepository;
    this.channels = deps?.channelRepo ?? channelRepository;
    this.audit = deps?.audit ?? auditService;
    this.nowProvider = deps?.nowProvider ?? (() => new Date());
  }

  public async trackCompetitor(
    workspaceId: string,
    input: CreateCompetitorInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<{ competitor: Record<string, unknown> }> {
    if (input.channelId) {
      const ch = await this.channels.findByIdInWorkspace(workspaceId, input.channelId);
      if (!ch) {
        throw new NotFoundError('Channel not found in workspace');
      }
    }

    const now = this.nowProvider();
    const recentVideos = (input.recentVideos ?? []).map((v) =>
      normalizeRecentVideo(v, now),
    );
    const computedAvgViews =
      input.avgViewsPerVideo ??
      (input.videoCount > 0
        ? Math.round(input.totalViews / input.videoCount)
        : recentVideos.length > 0
          ? Math.round(
              recentVideos.reduce((s, v) => s + v.views, 0) / recentVideos.length,
            )
          : 0);

    const tags = Array.from(
      new Set((input.nicheTags ?? []).map((t) => t.trim()).filter(Boolean)),
    );

    const saved = await this.competitors.upsertCompetitor({
      workspaceId,
      ...(input.channelId ? { channelId: input.channelId } : {}),
      youtubeChannelId: input.youtubeChannelId.trim(),
      title: input.title.trim(),
      ...(input.handle ? { handle: input.handle.trim() } : {}),
      status: 'ACTIVE',
      nicheTags: tags,
      subscriberCount: input.subscriberCount ?? 0,
      totalViews: input.totalViews ?? 0,
      videoCount: input.videoCount ?? 0,
      avgViewsPerVideo: computedAvgViews,
      uploadCadencePerWeek: input.uploadCadencePerWeek ?? 1,
      recentVideos,
      lastSyncedAt: now,
    });

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.CREATE,
      targetType: AuditTarget.CHANNEL,
      targetId: String(saved._id),
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      newState: {
        youtubeChannelId: saved.youtubeChannelId,
        title: saved.title,
        subscriberCount: saved.subscriberCount,
      },
      metadata: { event: 'COMPETITOR_TRACKED' },
    });

    return { competitor: serializeDocument(saved) };
  }

  public async listCompetitors(
    workspaceId: string,
    query: ListCompetitorsQueryInput,
  ): Promise<ListCompetitorsResult> {
    const [pageResult, summarySource] = await Promise.all([
      this.competitors.listByWorkspace(workspaceId, query),
      this.competitors.listByWorkspace(workspaceId, {
        ...(query.channelId ? { channelId: query.channelId } : {}),
        page: 1,
        limit: 100,
      }),
    ]);

    const allDocs: ICompetitorDocument[] = summarySource.data;
    const totalTracked = summarySource.total;
    const avgSubscribers =
      allDocs.length > 0
        ? Math.round(
            allDocs.reduce((sum, c) => sum + c.subscriberCount, 0) / allDocs.length,
          )
        : 0;
    const avgUploadCadencePerWeek =
      allDocs.length > 0
        ? Number(
            (
              allDocs.reduce((sum, c) => sum + c.uploadCadencePerWeek, 0) /
              allDocs.length
            ).toFixed(1),
          )
        : 0;

    const now = this.nowProvider();
    const topOutlierVideos: CompetitorOutlierVideo[] = allDocs
      .flatMap((c) =>
        c.recentVideos.map((v) => ({
          ...normalizeRecentVideo(v, now),
          competitorId: String(c._id),
          competitorTitle: c.title,
        })),
      )
      .sort((a, b) => b.viewsPerHour - a.viewsPerHour)
      .slice(0, 8);

    return {
      competitors: pageResult.data.map((doc) => serializeDocument(doc)),
      total: pageResult.total,
      page: pageResult.page,
      limit: pageResult.limit,
      totalPages: pageResult.totalPages,
      summary: {
        totalTracked,
        avgSubscribers,
        avgUploadCadencePerWeek,
        topOutlierVideos,
      },
    };
  }

  public async syncCompetitor(
    workspaceId: string,
    competitorId: string,
    input: SyncCompetitorInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<{ competitor: Record<string, unknown> }> {
    const existing = await this.competitors.findByIdInWorkspace(
      workspaceId,
      competitorId,
    );
    if (!existing) {
      throw new NotFoundError('Competitor not found in workspace');
    }

    const now = this.nowProvider();
    if (input.status !== undefined) existing.status = input.status;
    if (input.subscriberCount !== undefined) {
      existing.subscriberCount = input.subscriberCount;
    }
    if (input.totalViews !== undefined) existing.totalViews = input.totalViews;
    if (input.videoCount !== undefined) existing.videoCount = input.videoCount;
    if (input.uploadCadencePerWeek !== undefined) {
      existing.uploadCadencePerWeek = input.uploadCadencePerWeek;
    }
    if (input.recentVideos !== undefined) {
      existing.recentVideos = input.recentVideos.map((v) =>
        normalizeRecentVideo(v, now),
      );
    }

    existing.avgViewsPerVideo =
      existing.videoCount > 0
        ? Math.round(existing.totalViews / existing.videoCount)
        : existing.avgViewsPerVideo;
    existing.lastSyncedAt = now;

    const saved = await this.competitors.saveCompetitor(existing);

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.UPDATE,
      targetType: AuditTarget.CHANNEL,
      targetId: competitorId,
      newState: {
        subscriberCount: saved.subscriberCount,
        totalViews: saved.totalViews,
        avgViewsPerVideo: saved.avgViewsPerVideo,
      },
      metadata: { event: 'COMPETITOR_SYNCED' },
    });

    return { competitor: serializeDocument(saved) };
  }

  public async removeCompetitor(
    workspaceId: string,
    competitorId: string,
    auditContext?: WorkspaceAuditContext,
  ): Promise<{ deleted: true; competitorId: string }> {
    const deleted = await this.competitors.softDeleteInWorkspace(
      workspaceId,
      competitorId,
    );
    if (!deleted) {
      throw new NotFoundError('Competitor not found in workspace');
    }

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.DELETE,
      targetType: AuditTarget.CHANNEL,
      targetId: competitorId,
      metadata: {
        event: 'COMPETITOR_REMOVED',
        youtubeChannelId: deleted.youtubeChannelId,
      },
    });

    return { deleted: true, competitorId };
  }
}

export const competitorService = new CompetitorService();
