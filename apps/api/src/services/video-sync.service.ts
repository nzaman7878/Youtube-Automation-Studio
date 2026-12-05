import {
  AuditAction,
  AuditTarget,
  PrivacyStatus,
  QuotaConstants,
  VideoPipelineStatus,
  YOUTUBE_VIDEO_ID_REGEX,
  type ListVideosQueryInput,
  type SyncVideosRequestInput,
  type VideoMetadata,
} from '@yt-studio/shared';
import { config } from '../config.js';
import { NotFoundError, YouTubeApiError } from '../errors/app-error.js';
import { logger } from '../logger/index.js';
import { type IVideoDocument } from '../models/video.model.js';
import {
  channelRepository,
  type IChannelRepository,
} from '../repositories/channel.repository.js';
import {
  videoRepository,
  type IVideoRepository,
} from '../repositories/video.repository.js';
import { auditService, type IAuditService } from './audit.service.js';
import {
  channelSyncService,
  type ChannelSyncService,
} from './channel-sync.service.js';
import {
  videoCacheService,
  type CachedVideoRecord,
  type VideoCacheService,
} from './video-cache.service.js';
import { type WorkspaceAuditContext } from './workspace.service.js';
import {
  n8nTriggerDispatcher,
  type N8nTriggerDispatcherService,
} from './n8n-trigger-dispatcher.service.js';
import {
  youTubeClientService,
  type YouTubeClientService,
} from './youtube-client.service.js';

export const YOUTUBE_VIDEOS_BATCH_SIZE = 50;

export interface RawYouTubeVideoItem {
  id?: string;
  etag?: string;
  snippet?: {
    title?: string;
    description?: string;
    publishedAt?: string;
    tags?: string[];
    categoryId?: string;
    thumbnails?: {
      maxres?: { url?: string };
      standard?: { url?: string };
      high?: { url?: string };
      medium?: { url?: string };
      default?: { url?: string };
    };
  };
  contentDetails?: {
    duration?: string;
    definition?: string;
  };
  status?: {
    privacyStatus?: string;
    publishAt?: string;
    uploadStatus?: string;
  };
  statistics?: {
    viewCount?: string;
    likeCount?: string;
    commentCount?: string;
  };
}

interface RawYouTubeVideosListResponse {
  items?: RawYouTubeVideoItem[];
}

export interface SyncVideosResult {
  channelId: string;
  youtubeChannelId: string;
  syncedCount: number;
  batchesFetched: number;
  quotaUnitsEstimated: number;
  missingVideoIds: string[];
  videos: CachedVideoRecord[];
}

export interface GetVideoResult {
  video: CachedVideoRecord;
  cacheHit: boolean;
  refreshedFromYouTube: boolean;
}

export interface ListVideosResult {
  videos: CachedVideoRecord[];
  pagination: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}

/**
 * Parses a YouTube ISO-8601 duration string (e.g. "PT1H2M30S", "P1DT12H", "PT45S")
 * into total integer seconds.
 */
export function parseIso8601DurationSeconds(isoDuration?: string): number | undefined {
  if (!isoDuration || typeof isoDuration !== 'string') {
    return undefined;
  }

  const match =
    /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/i.exec(
      isoDuration.trim(),
    );
  if (!match) {
    return undefined;
  }

  const days = Number(match[1] ?? 0);
  const hours = Number(match[2] ?? 0);
  const minutes = Number(match[3] ?? 0);
  const seconds = Math.round(Number(match[4] ?? 0));

  if ([days, hours, minutes, seconds].some((n) => Number.isNaN(n))) {
    return undefined;
  }

  return days * 86400 + hours * 3600 + minutes * 60 + seconds;
}

export function chunkArray<T>(items: readonly T[], size: number): T[][] {
  if (size <= 0) {
    return [Array.from(items)];
  }
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

function parseOptionalInt(value?: string): number {
  if (!value) {
    return 0;
  }
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

function normalizePrivacyStatus(raw?: string): PrivacyStatus {
  if (raw === PrivacyStatus.PUBLIC) {
    return PrivacyStatus.PUBLIC;
  }
  if (raw === PrivacyStatus.UNLISTED) {
    return PrivacyStatus.UNLISTED;
  }
  return PrivacyStatus.PRIVATE;
}

function sanitizeTags(rawTags?: string[]): string[] {
  if (!Array.isArray(rawTags)) {
    return [];
  }

  const result: string[] = [];
  let runningLength = 0;
  for (const tag of rawTags) {
    const trimmed = tag.trim().slice(0, 100);
    if (!trimmed) {
      continue;
    }
    const separator = result.length > 0 ? 1 : 0;
    if (runningLength + separator + trimmed.length > 500) {
      break;
    }
    result.push(trimmed);
    runningLength += separator + trimmed.length;
  }
  return result;
}

function resolveBestThumbnailUrl(
  thumbnails?: NonNullable<RawYouTubeVideoItem['snippet']>['thumbnails'],
): string | undefined {
  return (
    thumbnails?.maxres?.url ??
    thumbnails?.standard?.url ??
    thumbnails?.high?.url ??
    thumbnails?.medium?.url ??
    thumbnails?.default?.url
  );
}

function parseOptionalDate(raw?: string): Date | undefined {
  if (!raw) {
    return undefined;
  }
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
}

function resolvePipelineStatus(
  privacyStatus: PrivacyStatus,
  scheduledPublishTime?: Date,
): VideoPipelineStatus {
  if (
    privacyStatus === PrivacyStatus.PRIVATE &&
    scheduledPublishTime &&
    scheduledPublishTime.getTime() > Date.now()
  ) {
    return VideoPipelineStatus.SCHEDULED;
  }
  return VideoPipelineStatus.PUBLISHED;
}

function toSerializedRecord(doc: IVideoDocument): CachedVideoRecord {
  const json = typeof doc.toJSON === 'function' ? doc.toJSON() : doc;
  return json as CachedVideoRecord;
}

export class VideoSyncService {
  private readonly channels: IChannelRepository;
  private readonly videos: IVideoRepository;
  private readonly channelSync: ChannelSyncService;
  private readonly ytClient: YouTubeClientService;
  private readonly cache: VideoCacheService;
  private readonly audit: IAuditService;
  private readonly triggers?: N8nTriggerDispatcherService;

  constructor(deps?: {
    channelRepo?: IChannelRepository;
    videoRepo?: IVideoRepository;
    channelSync?: ChannelSyncService;
    ytClient?: YouTubeClientService;
    cache?: VideoCacheService;
    audit?: IAuditService;
    triggers?: N8nTriggerDispatcherService;
  }) {
    this.channels = deps?.channelRepo ?? channelRepository;
    this.videos = deps?.videoRepo ?? videoRepository;
    this.channelSync = deps?.channelSync ?? channelSyncService;
    this.ytClient = deps?.ytClient ?? youTubeClientService;
    this.cache = deps?.cache ?? videoCacheService;
    this.audit = deps?.audit ?? auditService;
    this.triggers =
      deps?.triggers ?? (config.NODE_ENV === 'test' ? undefined : n8nTriggerDispatcher);
  }

  private async upsertFromYouTubeItem(
    workspaceId: string,
    channelId: string,
    item: RawYouTubeVideoItem,
    syncedAt: Date,
  ): Promise<CachedVideoRecord | null> {
    if (!item.id || !YOUTUBE_VIDEO_ID_REGEX.test(item.id)) {
      return null;
    }

    const privacyStatus = normalizePrivacyStatus(item.status?.privacyStatus);
    const scheduledPublishTime = parseOptionalDate(item.status?.publishAt);
    const rawTitle = item.snippet?.title?.trim() ?? '';
    const title = (rawTitle.length > 0 ? rawTitle : 'Untitled Video').slice(0, 100);
    const description = (item.snippet?.description ?? '').slice(0, 5000);

    const metadata: VideoMetadata = {
      title,
      description,
      tags: sanitizeTags(item.snippet?.tags),
      categoryId: item.snippet?.categoryId?.trim() || '27',
      privacyStatus,
      scheduledPublishTime,
      playlistIds: [],
    };

    const durationSeconds = parseIso8601DurationSeconds(item.contentDetails?.duration);
    const thumbnailUrl = resolveBestThumbnailUrl(item.snippet?.thumbnails);
    const resolution =
      item.contentDetails?.definition === 'hd'
        ? 'HD'
        : item.contentDetails?.definition === 'sd'
          ? 'SD'
          : undefined;

    const existingBefore = await this.videos.findByYouTubeIdInWorkspace(
      workspaceId,
      item.id,
    );

    const saved = await this.videos.upsertSyncedVideo({
      workspaceId,
      channelId,
      youtubeVideoId: item.id,
      status: resolvePipelineStatus(privacyStatus, scheduledPublishTime),
      metadata,
      assets: {
        ...(thumbnailUrl ? { thumbnailUrl } : {}),
        ...(durationSeconds !== undefined ? { durationSeconds } : {}),
        ...(resolution ? { resolution } : {}),
      },
      statistics: {
        viewCount: parseOptionalInt(item.statistics?.viewCount),
        likeCount: parseOptionalInt(item.statistics?.likeCount),
        commentCount: parseOptionalInt(item.statistics?.commentCount),
      },
      publishedAt: parseOptionalDate(item.snippet?.publishedAt),
      etag: item.etag,
      lastSyncedAt: syncedAt,
    });

    const serialized = toSerializedRecord(saved);
    const id = typeof serialized['id'] === 'string' ? serialized['id'] : String(saved._id);
    await this.cache.invalidateVideo(workspaceId, id, item.id);
    await this.cache.setVideo(serialized);

    if (!existingBefore && this.triggers) {
      await this.triggers.emitTriggerEventSafe({
        workspaceId,
        eventType: 'video.drafted',
        channelId,
        data: {
          videoId: id,
          youtubeVideoId: item.id,
          title,
          status: saved.status,
          source: 'youtube_sync',
        },
      });
    }

    return serialized;
  }

  public async syncChannelVideos(
    workspaceId: string,
    input: SyncVideosRequestInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<SyncVideosResult> {
    const channel = await this.channels.findByIdInWorkspace(workspaceId, input.channelId);
    if (!channel) {
      throw new NotFoundError('YouTube channel not found in workspace');
    }

    let quotaUnitsEstimated = 0;
    const targetIds: string[] = [];
    const seenIds = new Set<string>();

    if (input.videoIds && input.videoIds.length > 0) {
      for (const id of input.videoIds) {
        if (!seenIds.has(id)) {
          seenIds.add(id);
          targetIds.push(id);
        }
      }
    } else {
      const channelSyncRes = await this.channelSync.syncChannel(
        workspaceId,
        input.channelId,
        {
          includeUploads: true,
          ...(input.maxPages !== undefined ? { maxPages: input.maxPages } : {}),
          ...(input.maxResultsPerPage !== undefined
            ? { maxResults: input.maxResultsPerPage }
            : {}),
        },
        auditContext,
      );
      quotaUnitsEstimated += channelSyncRes.quotaUnitsEstimated;

      for (const item of channelSyncRes.uploads.items) {
        if (item.videoId && YOUTUBE_VIDEO_ID_REGEX.test(item.videoId) && !seenIds.has(item.videoId)) {
          seenIds.add(item.videoId);
          targetIds.push(item.videoId);
        }
      }
    }

    const batches = chunkArray(targetIds, YOUTUBE_VIDEOS_BATCH_SIZE);
    const syncedVideos: CachedVideoRecord[] = [];
    const foundYouTubeIds = new Set<string>();
    let batchesFetched = 0;

    for (const batch of batches) {
      const response = await this.ytClient.get<RawYouTubeVideosListResponse>({
        surface: 'data',
        path: '/videos',
        query: {
          part: 'snippet,contentDetails,status,statistics',
          id: batch.join(','),
        },
        workspaceId,
        channelId: input.channelId,
        quotaCost: QuotaConstants.COST_READ_LIST,
      });

      batchesFetched += 1;
      quotaUnitsEstimated += QuotaConstants.COST_READ_LIST;

      const syncedAt = new Date();
      for (const item of response.data.items ?? []) {
        const record = await this.upsertFromYouTubeItem(
          workspaceId,
          input.channelId,
          item,
          syncedAt,
        );
        if (record && item.id) {
          foundYouTubeIds.add(item.id);
          syncedVideos.push(record);
        }
      }
    }

    const missingVideoIds = targetIds.filter((id) => !foundYouTubeIds.has(id));

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.UPDATE,
      targetType: AuditTarget.VIDEO,
      targetId: input.channelId,
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      newState: {
        channelId: input.channelId,
        syncedCount: syncedVideos.length,
        batchesFetched,
        quotaUnitsEstimated,
      },
      metadata: {
        event: 'VIDEOS_SYNCED',
        missingVideoCount: missingVideoIds.length,
      },
    });

    logger.info(
      {
        workspaceId,
        channelId: input.channelId,
        syncedCount: syncedVideos.length,
        batchesFetched,
        quotaUnitsEstimated,
      },
      'Completed YouTube video batch sync',
    );

    return {
      channelId: input.channelId,
      youtubeChannelId: channel.youtubeChannelId,
      syncedCount: syncedVideos.length,
      batchesFetched,
      quotaUnitsEstimated,
      missingVideoIds,
      videos: syncedVideos,
    };
  }

  public async listVideos(
    workspaceId: string,
    query: ListVideosQueryInput,
  ): Promise<ListVideosResult> {
    const paginated = await this.videos.listByWorkspace(workspaceId, {
      channelId: query.channelId,
      status: query.status,
      privacyStatus: query.privacyStatus,
      search: query.search,
      page: query.page,
      limit: query.limit,
    });

    const videos = paginated.data.map(toSerializedRecord);
    for (const video of videos) {
      await this.cache.setVideo(video);
    }

    return {
      videos,
      pagination: {
        total: paginated.total,
        page: paginated.page,
        limit: paginated.limit,
        totalPages: paginated.totalPages,
      },
    };
  }

  public async getVideo(
    workspaceId: string,
    videoId: string,
    options?: { refresh?: boolean },
    auditContext?: WorkspaceAuditContext,
  ): Promise<GetVideoResult> {
    if (!options?.refresh) {
      const cached = await this.cache.getById(workspaceId, videoId);
      if (cached) {
        return {
          video: cached,
          cacheHit: true,
          refreshedFromYouTube: false,
        };
      }
    }

    const doc = await this.videos.findByIdInWorkspace(workspaceId, videoId);
    if (!doc) {
      throw new NotFoundError('Video not found in workspace');
    }

    if (options?.refresh && doc.youtubeVideoId) {
      const response = await this.ytClient.get<RawYouTubeVideosListResponse>({
        surface: 'data',
        path: '/videos',
        query: {
          part: 'snippet,contentDetails,status,statistics',
          id: doc.youtubeVideoId,
        },
        workspaceId,
        channelId: doc.channelId,
        quotaCost: QuotaConstants.COST_READ_LIST,
      });

      const remoteItem = response.data.items?.[0];
      if (!remoteItem?.id) {
        throw new YouTubeApiError('Video was not returned by YouTube Data API', 404, {
          youtubeVideoId: doc.youtubeVideoId,
        });
      }

      const refreshed = await this.upsertFromYouTubeItem(
        workspaceId,
        doc.channelId,
        remoteItem,
        new Date(),
      );
      if (!refreshed) {
        throw new YouTubeApiError('Unable to parse refreshed YouTube video payload');
      }

      await this.audit.recordSafe({
        workspaceId,
        userId: auditContext?.actorUserId,
        action: AuditAction.UPDATE,
        targetType: AuditTarget.VIDEO,
        targetId: videoId,
        ipAddress: auditContext?.ipAddress,
        userAgent: auditContext?.userAgent,
        newState: {
          youtubeVideoId: doc.youtubeVideoId,
          refreshedFromYouTube: true,
        },
        metadata: {
          event: 'VIDEO_REFRESHED',
        },
      });

      return {
        video: refreshed,
        cacheHit: false,
        refreshedFromYouTube: true,
      };
    }

    const serialized = toSerializedRecord(doc);
    await this.cache.setVideo(serialized);
    return {
      video: serialized,
      cacheHit: false,
      refreshedFromYouTube: false,
    };
  }
}

export const videoSyncService = new VideoSyncService();
