import {
  AuditAction,
  AuditTarget,
  PrivacyStatus,
  QuotaConstants,
  VideoPipelineStatus,
  type DispatchDueSchedulesInput,
  type ListScheduledVideosQueryInput,
  type PublishVideoNowInput,
  type ScheduleVideoPublishInput,
  type VideoMetadata,
} from '@yt-studio/shared';
import { config } from '../config.js';
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
} from '../errors/app-error.js';
import { logger } from '../logger/index.js';
import { type IVideoDocument } from '../models/video.model.js';
import {
  videoRepository,
  type IVideoRepository,
} from '../repositories/video.repository.js';
import { auditService, type IAuditService } from './audit.service.js';
import { videoCacheService, type VideoCacheService } from './video-cache.service.js';
import { type WorkspaceAuditContext } from './workspace.service.js';
import {
  n8nTriggerDispatcher,
  type N8nTriggerDispatcherService,
} from './n8n-trigger-dispatcher.service.js';
import {
  youTubeClientService,
  type YouTubeClientService,
} from './youtube-client.service.js';

export const MIN_SCHEDULE_LEAD_SECONDS = 60;

interface RawYouTubeStatusUpdateResponse {
  id?: string;
  etag?: string;
  status?: {
    privacyStatus?: string;
    publishAt?: string;
  };
}

export interface SchedulePublishResult {
  video: Record<string, unknown>;
  scheduledPublishTime: string;
  syncedToYouTube: boolean;
  quotaUnitsCharged: number;
}

export interface PublishNowResult {
  video: Record<string, unknown>;
  youtubeVideoId: string;
  privacyStatus: PrivacyStatus;
  quotaUnitsCharged: number;
}

export interface CancelScheduleResult {
  video: Record<string, unknown>;
  syncedToYouTube: boolean;
  quotaUnitsCharged: number;
}

export interface DispatchDueSchedulesResult {
  asOf: string;
  checkedCount: number;
  publishedCount: number;
  publishedVideoIds: string[];
  failed: Array<{ videoId: string; error: string }>;
}

function serializeVideo(doc: IVideoDocument): Record<string, unknown> {
  return (typeof doc.toJSON === 'function' ? doc.toJSON() : doc) as Record<string, unknown>;
}

export class VideoPublishService {
  private readonly videos: IVideoRepository;
  private readonly ytClient: YouTubeClientService;
  private readonly cache: VideoCacheService;
  private readonly audit: IAuditService;
  private readonly triggers?: N8nTriggerDispatcherService;
  private readonly nowProvider: () => Date;

  constructor(deps?: {
    videoRepo?: IVideoRepository;
    ytClient?: YouTubeClientService;
    videoCache?: VideoCacheService;
    audit?: IAuditService;
    triggers?: N8nTriggerDispatcherService;
    nowProvider?: () => Date;
  }) {
    this.videos = deps?.videoRepo ?? videoRepository;
    this.ytClient = deps?.ytClient ?? youTubeClientService;
    this.cache = deps?.videoCache ?? videoCacheService;
    this.audit = deps?.audit ?? auditService;
    this.triggers =
      deps?.triggers ?? (config.NODE_ENV === 'test' ? undefined : n8nTriggerDispatcher);
    this.nowProvider = deps?.nowProvider ?? (() => new Date());
  }

  public async schedulePublish(
    workspaceId: string,
    videoId: string,
    input: ScheduleVideoPublishInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<SchedulePublishResult> {
    const existing = await this.videos.findByIdInWorkspace(workspaceId, videoId);
    if (!existing) {
      throw new NotFoundError('Video not found in workspace');
    }

    if (
      existing.status === VideoPipelineStatus.PUBLISHED &&
      existing.metadata.privacyStatus === PrivacyStatus.PUBLIC
    ) {
      throw new ConflictError(
        'Video is already publicly published on YouTube and cannot be scheduled',
      );
    }

    const now = this.nowProvider();
    const minValidTimestamp = now.getTime() + MIN_SCHEDULE_LEAD_SECONDS * 1000;
    if (input.scheduledPublishTime.getTime() < minValidTimestamp) {
      throw new BadRequestError(
        `scheduledPublishTime must be at least ${MIN_SCHEDULE_LEAD_SECONDS} seconds in the future`,
      );
    }

    // YouTube Data API requires privacyStatus='private' whenever status.publishAt is set
    const nextMetadata: VideoMetadata = {
      ...existing.metadata,
      privacyStatus: PrivacyStatus.PRIVATE,
      scheduledPublishTime: input.scheduledPublishTime,
    };

    let syncedToYouTube = false;
    let quotaUnitsCharged = 0;
    let nextEtag = existing.etag;
    let nextSyncedAt = existing.lastSyncedAt;

    if (existing.youtubeVideoId && input.syncToYouTube !== false) {
      const response = await this.ytClient.put<RawYouTubeStatusUpdateResponse>({
        surface: 'data',
        path: '/videos',
        query: { part: 'status' },
        body: {
          id: existing.youtubeVideoId,
          status: {
            privacyStatus: PrivacyStatus.PRIVATE,
            publishAt: input.scheduledPublishTime.toISOString(),
          },
        },
        workspaceId,
        channelId: existing.channelId,
        quotaCost: QuotaConstants.COST_MUTATION,
      });

      syncedToYouTube = true;
      quotaUnitsCharged = QuotaConstants.COST_MUTATION;
      nextEtag = response.data.etag ?? existing.etag;
      nextSyncedAt = now;
    }

    const updated = await this.videos.updateUploadSessionState(workspaceId, videoId, {
      status: VideoPipelineStatus.SCHEDULED,
      metadata: nextMetadata,
      ...(nextEtag !== undefined ? { etag: nextEtag } : {}),
      ...(nextSyncedAt !== undefined ? { lastSyncedAt: nextSyncedAt } : {}),
    });

    const serialized = serializeVideo(updated ?? existing);
    await this.cache.invalidateVideo(workspaceId, videoId, existing.youtubeVideoId);
    await this.cache.setVideo(serialized);

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.UPDATE,
      targetType: AuditTarget.VIDEO,
      targetId: videoId,
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      previousState: {
        status: existing.status,
        privacyStatus: existing.metadata.privacyStatus,
        scheduledPublishTime: existing.metadata.scheduledPublishTime,
      },
      newState: {
        status: VideoPipelineStatus.SCHEDULED,
        privacyStatus: PrivacyStatus.PRIVATE,
        scheduledPublishTime: input.scheduledPublishTime.toISOString(),
      },
      metadata: {
        event: 'VIDEO_SCHEDULED',
        syncedToYouTube,
        quotaUnitsCharged,
      },
    });

    if (this.triggers) {
      await this.triggers.emitTriggerEventSafe(
        {
          workspaceId,
          eventType: 'video.scheduled',
          channelId: existing.channelId,
          data: {
            videoId,
            title: nextMetadata.title,
            scheduledPublishTime: input.scheduledPublishTime.toISOString(),
            syncedToYouTube,
          },
        },
        auditContext,
      );
    }

    logger.info(
      {
        workspaceId,
        videoId,
        scheduledPublishTime: input.scheduledPublishTime.toISOString(),
        syncedToYouTube,
      },
      'Scheduled video publish time',
    );

    return {
      video: serialized,
      scheduledPublishTime: input.scheduledPublishTime.toISOString(),
      syncedToYouTube,
      quotaUnitsCharged,
    };
  }

  public async publishNow(
    workspaceId: string,
    videoId: string,
    input: PublishVideoNowInput = { privacyStatus: PrivacyStatus.PUBLIC },
    auditContext?: WorkspaceAuditContext,
  ): Promise<PublishNowResult> {
    const existing = await this.videos.findByIdInWorkspace(workspaceId, videoId);
    if (!existing) {
      throw new NotFoundError('Video not found in workspace');
    }

    if (!existing.youtubeVideoId) {
      throw new BadRequestError('Video must be uploaded to YouTube before publishing');
    }

    const targetPrivacy =
      input.privacyStatus === PrivacyStatus.UNLISTED
        ? PrivacyStatus.UNLISTED
        : PrivacyStatus.PUBLIC;

    const now = this.nowProvider();
    const response = await this.ytClient.put<RawYouTubeStatusUpdateResponse>({
      surface: 'data',
      path: '/videos',
      query: { part: 'status' },
      body: {
        id: existing.youtubeVideoId,
        status: {
          privacyStatus: targetPrivacy,
        },
      },
      workspaceId,
      channelId: existing.channelId,
      quotaCost: QuotaConstants.COST_MUTATION,
    });

    const nextMetadata: VideoMetadata = {
      title: existing.metadata.title,
      description: existing.metadata.description,
      tags: existing.metadata.tags,
      categoryId: existing.metadata.categoryId,
      privacyStatus: targetPrivacy,
      playlistIds: existing.metadata.playlistIds ?? [],
    };

    const updated = await this.videos.updateUploadSessionState(workspaceId, videoId, {
      status: VideoPipelineStatus.PUBLISHED,
      metadata: nextMetadata,
      publishedAt: existing.publishedAt ?? now,
      etag: response.data.etag ?? existing.etag,
      lastSyncedAt: now,
    });

    const serialized = serializeVideo(updated ?? existing);
    await this.cache.invalidateVideo(workspaceId, videoId, existing.youtubeVideoId);
    await this.cache.setVideo(serialized);

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.PUBLISH,
      targetType: AuditTarget.VIDEO,
      targetId: videoId,
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      previousState: {
        status: existing.status,
        privacyStatus: existing.metadata.privacyStatus,
        scheduledPublishTime: existing.metadata.scheduledPublishTime,
      },
      newState: {
        status: VideoPipelineStatus.PUBLISHED,
        privacyStatus: targetPrivacy,
      },
      metadata: {
        event: 'VIDEO_PUBLISHED',
        youtubeVideoId: existing.youtubeVideoId,
        quotaUnitsCharged: QuotaConstants.COST_MUTATION,
      },
    });

    if (this.triggers) {
      await this.triggers.emitTriggerEventSafe(
        {
          workspaceId,
          eventType: 'video.published',
          channelId: existing.channelId,
          data: {
            videoId,
            youtubeVideoId: existing.youtubeVideoId,
            title: nextMetadata.title,
            privacyStatus: targetPrivacy,
          },
        },
        auditContext,
      );
    }

    return {
      video: serialized,
      youtubeVideoId: existing.youtubeVideoId,
      privacyStatus: targetPrivacy,
      quotaUnitsCharged: QuotaConstants.COST_MUTATION,
    };
  }

  public async cancelSchedule(
    workspaceId: string,
    videoId: string,
    auditContext?: WorkspaceAuditContext,
  ): Promise<CancelScheduleResult> {
    const existing = await this.videos.findByIdInWorkspace(workspaceId, videoId);
    if (!existing) {
      throw new NotFoundError('Video not found in workspace');
    }

    if (
      existing.status !== VideoPipelineStatus.SCHEDULED &&
      !existing.metadata.scheduledPublishTime
    ) {
      throw new ConflictError('Video does not have an active publish schedule');
    }

    const now = this.nowProvider();
    let syncedToYouTube = false;
    let quotaUnitsCharged = 0;
    let nextEtag = existing.etag;

    if (existing.youtubeVideoId) {
      const response = await this.ytClient.put<RawYouTubeStatusUpdateResponse>({
        surface: 'data',
        path: '/videos',
        query: { part: 'status' },
        body: {
          id: existing.youtubeVideoId,
          status: {
            privacyStatus: PrivacyStatus.PRIVATE,
          },
        },
        workspaceId,
        channelId: existing.channelId,
        quotaCost: QuotaConstants.COST_MUTATION,
      });
      syncedToYouTube = true;
      quotaUnitsCharged = QuotaConstants.COST_MUTATION;
      nextEtag = response.data.etag ?? existing.etag;
    }

    const nextMetadata: VideoMetadata = {
      title: existing.metadata.title,
      description: existing.metadata.description,
      tags: existing.metadata.tags,
      categoryId: existing.metadata.categoryId,
      privacyStatus: PrivacyStatus.PRIVATE,
      playlistIds: existing.metadata.playlistIds ?? [],
    };

    const revertedStatus = existing.youtubeVideoId
      ? VideoPipelineStatus.PUBLISHED
      : VideoPipelineStatus.SEO_REVIEW;

    const updated = await this.videos.updateUploadSessionState(workspaceId, videoId, {
      status: revertedStatus,
      metadata: nextMetadata,
      ...(nextEtag !== undefined ? { etag: nextEtag } : {}),
      ...(syncedToYouTube ? { lastSyncedAt: now } : {}),
    });

    const serialized = serializeVideo(updated ?? existing);
    await this.cache.invalidateVideo(workspaceId, videoId, existing.youtubeVideoId);
    await this.cache.setVideo(serialized);

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.UPDATE,
      targetType: AuditTarget.VIDEO,
      targetId: videoId,
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      previousState: {
        status: existing.status,
        scheduledPublishTime: existing.metadata.scheduledPublishTime,
      },
      newState: {
        status: revertedStatus,
        privacyStatus: PrivacyStatus.PRIVATE,
      },
      metadata: {
        event: 'VIDEO_SCHEDULE_CANCELLED',
        syncedToYouTube,
        quotaUnitsCharged,
      },
    });

    return {
      video: serialized,
      syncedToYouTube,
      quotaUnitsCharged,
    };
  }

  public async listScheduled(
    workspaceId: string,
    query: ListScheduledVideosQueryInput,
  ): Promise<{
    videos: Record<string, unknown>[];
    pagination: { total: number; page: number; limit: number; totalPages: number };
  }> {
    const paginated = await this.videos.listScheduledByWorkspace(workspaceId, {
      channelId: query.channelId,
      page: query.page,
      limit: query.limit,
    });

    return {
      videos: paginated.data.map(serializeVideo),
      pagination: {
        total: paginated.total,
        page: paginated.page,
        limit: paginated.limit,
        totalPages: paginated.totalPages,
      },
    };
  }

  public async dispatchDueSchedules(
    workspaceId: string,
    input: DispatchDueSchedulesInput = {},
    auditContext?: WorkspaceAuditContext,
  ): Promise<DispatchDueSchedulesResult> {
    const asOf = input.asOf ?? this.nowProvider();
    const dueVideos = await this.videos.findDueScheduledVideos(
      workspaceId,
      asOf,
      input.channelId,
    );

    const publishedVideoIds: string[] = [];
    const failed: Array<{ videoId: string; error: string }> = [];

    for (const video of dueVideos) {
      const id = String(video._id);
      try {
        await this.publishNow(
          workspaceId,
          id,
          { privacyStatus: PrivacyStatus.PUBLIC },
          auditContext,
        );
        publishedVideoIds.push(id);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unknown publish failure';
        failed.push({ videoId: id, error: message });
        logger.warn({ workspaceId, videoId: id, err }, 'Failed to publish scheduled video');
        if (this.triggers) {
          await this.triggers.emitTriggerEventSafe(
            {
              workspaceId,
              eventType: 'video.failed',
              channelId: video.channelId,
              data: {
                videoId: id,
                error: message,
                source: 'scheduled_publish',
              },
            },
            auditContext,
          );
        }
      }
    }

    return {
      asOf: asOf.toISOString(),
      checkedCount: dueVideos.length,
      publishedCount: publishedVideoIds.length,
      publishedVideoIds,
      failed,
    };
  }
}

export const videoPublishService = new VideoPublishService();
