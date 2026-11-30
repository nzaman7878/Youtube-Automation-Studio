import {
  AuditAction,
  AuditTarget,
  QuotaConstants,
  type ChannelMetadata,
  type ListUploadsPlaylistQuery,
  type SyncChannelInput,
} from '@yt-studio/shared';
import { BadRequestError, NotFoundError, YouTubeApiError } from '../errors/app-error.js';
import { logger } from '../logger/index.js';
import {
  channelRepository,
  type IChannelRepository,
} from '../repositories/channel.repository.js';
import { auditService, type IAuditService } from './audit.service.js';
import { type WorkspaceAuditContext } from './workspace.service.js';
import {
  youTubeClientService,
  type YouTubeClientService,
} from './youtube-client.service.js';

export interface UploadsPlaylistItemDto {
  playlistItemId: string;
  videoId: string;
  title: string;
  description: string;
  publishedAt?: string;
  thumbnailUrl?: string;
  position: number;
}

export interface UploadsPlaylistResult {
  uploadsPlaylistId: string | null;
  items: UploadsPlaylistItemDto[];
  nextPageToken?: string;
  totalResults: number;
  pagesFetched: number;
}

export interface ChannelSyncResult {
  channel: Record<string, unknown>;
  uploads: UploadsPlaylistResult;
  quotaUnitsEstimated: number;
}

export interface WorkspaceChannelSyncAllResult {
  synced: Array<{ channelId: string; youtubeChannelId: string; uploadsDiscovered: number }>;
  failed: Array<{ channelId: string; youtubeChannelId: string; error: string }>;
}

interface RawYouTubeChannelResponse {
  items?: Array<{
    id?: string;
    snippet?: {
      title?: string;
      description?: string;
      customUrl?: string;
      country?: string;
      defaultLanguage?: string;
      thumbnails?: {
        high?: { url?: string };
        medium?: { url?: string };
        default?: { url?: string };
      };
    };
    statistics?: {
      subscriberCount?: string;
      videoCount?: string;
      viewCount?: string;
    };
    contentDetails?: {
      relatedPlaylists?: {
        uploads?: string;
      };
    };
  }>;
}

interface RawYouTubePlaylistItemsResponse {
  nextPageToken?: string;
  pageInfo?: {
    totalResults?: number;
  };
  items?: Array<{
    id?: string;
    snippet?: {
      title?: string;
      description?: string;
      publishedAt?: string;
      position?: number;
      resourceId?: {
        videoId?: string;
      };
      thumbnails?: {
        high?: { url?: string };
        medium?: { url?: string };
        default?: { url?: string };
      };
    };
    contentDetails?: {
      videoId?: string;
      videoPublishedAt?: string;
    };
  }>;
}

/**
 * Synchronizes connected YouTube channel metadata (`channels.list`) and discovers uploaded video
 * IDs via `playlistItems.list` (1 quota unit/page) to avoid costly `search.list` calls.
 */
export class ChannelSyncService {
  private readonly channelRepo: IChannelRepository;
  private readonly ytClient: YouTubeClientService;
  private readonly audit: IAuditService;

  constructor(
    channelRepo: IChannelRepository = channelRepository,
    ytClient: YouTubeClientService = youTubeClientService,
    audit: IAuditService = auditService,
  ) {
    this.channelRepo = channelRepo;
    this.ytClient = ytClient;
    this.audit = audit;
  }

  public async syncChannel(
    workspaceId: string,
    channelId: string,
    options: Partial<SyncChannelInput> = {},
    auditMeta: WorkspaceAuditContext = {},
  ): Promise<ChannelSyncResult> {
    const channel = await this.channelRepo.findByIdInWorkspace(workspaceId, channelId);
    if (!channel) {
      throw new NotFoundError('Channel not found in this workspace');
    }
    if (!channel.isActive) {
      throw new BadRequestError('Cannot sync an inactive or disconnected channel');
    }

    const includeUploads = options.includeUploads ?? true;
    const maxPages = Math.min(20, Math.max(1, options.maxPages ?? 5));
    const maxResults = Math.min(50, Math.max(1, options.maxResults ?? 50));

    await this.channelRepo.updateSyncState(workspaceId, channelId, {
      syncStatus: 'SYNCING',
    });

    let quotaUnitsEstimated = 0;

    try {
      const channelResponse = await this.ytClient.get<RawYouTubeChannelResponse>({
        surface: 'data',
        path: '/channels',
        query: {
          part: 'snippet,statistics,contentDetails',
          id: channel.youtubeChannelId,
        },
        workspaceId,
        channelId,
        quotaCost: QuotaConstants.COST_READ_LIST,
      });
      quotaUnitsEstimated += QuotaConstants.COST_READ_LIST;

      const remoteChannel = channelResponse.data.items?.[0];
      if (!remoteChannel) {
        throw new YouTubeApiError(
          `YouTube channel '${channel.youtubeChannelId}' was not returned by upstream API`,
          404,
          { youtubeChannelId: channel.youtubeChannelId },
        );
      }

      const snippet = remoteChannel.snippet ?? {};
      const stats = remoteChannel.statistics ?? {};
      const thumbs = snippet.thumbnails;
      const thumbnailUrl =
        thumbs?.high?.url ??
        thumbs?.medium?.url ??
        thumbs?.default?.url ??
        channel.metadata.thumbnailUrl;

      const nextMetadata: ChannelMetadata = {
        title: snippet.title ?? channel.metadata.title,
        description: snippet.description ?? channel.metadata.description,
        customUrl: snippet.customUrl ?? channel.metadata.customUrl,
        thumbnailUrl,
        subscriberCount: Number(stats.subscriberCount ?? channel.metadata.subscriberCount) || 0,
        videoCount: Number(stats.videoCount ?? channel.metadata.videoCount) || 0,
        viewCount: Number(stats.viewCount ?? channel.metadata.viewCount) || 0,
        defaultLanguage: snippet.defaultLanguage ?? channel.metadata.defaultLanguage ?? 'en',
        country: snippet.country ?? channel.metadata.country,
      };

      const uploadsPlaylistId =
        remoteChannel.contentDetails?.relatedPlaylists?.uploads ?? channel.uploadsPlaylistId;

      let uploads: UploadsPlaylistResult = {
        uploadsPlaylistId: uploadsPlaylistId ?? null,
        items: [],
        totalResults: 0,
        pagesFetched: 0,
      };

      if (includeUploads && uploadsPlaylistId) {
        uploads = await this.fetchUploadsPlaylistPages(
          workspaceId,
          channelId,
          uploadsPlaylistId,
          maxResults,
          maxPages,
          options.pageToken,
        );
        quotaUnitsEstimated += uploads.pagesFetched * QuotaConstants.COST_READ_LIST;
      }

      const syncedAt = new Date();
      const updated = await this.channelRepo.updateSyncState(workspaceId, channelId, {
        syncStatus: 'IDLE',
        lastSyncedAt: syncedAt,
        uploadsPlaylistId,
        metadata: nextMetadata,
      });

      const dto = (updated ?? channel).toJSON() as Record<string, unknown>;

      await this.audit.recordSafe({
        workspaceId,
        userId: auditMeta.actorUserId,
        action: AuditAction.UPDATE,
        targetType: AuditTarget.CHANNEL,
        targetId: channel.youtubeChannelId,
        ipAddress: auditMeta.ipAddress,
        userAgent: auditMeta.userAgent,
        metadata: {
          event: 'CHANNEL_SYNCED',
          channelId,
          uploadsPlaylistId: uploadsPlaylistId ?? null,
          uploadsDiscovered: uploads.items.length,
          quotaUnitsEstimated,
        },
      });

      return {
        channel: dto,
        uploads,
        quotaUnitsEstimated,
      };
    } catch (err) {
      await this.channelRepo.updateSyncState(workspaceId, channelId, {
        syncStatus: 'ERROR',
      });
      throw err;
    }
  }

  public async listUploadsPlaylist(
    workspaceId: string,
    channelId: string,
    query: Partial<ListUploadsPlaylistQuery> = {},
  ): Promise<UploadsPlaylistResult> {
    const channel = await this.channelRepo.findByIdInWorkspace(workspaceId, channelId);
    if (!channel) {
      throw new NotFoundError('Channel not found in this workspace');
    }
    if (!channel.isActive) {
      throw new BadRequestError('Cannot list uploads for an inactive channel');
    }

    let uploadsPlaylistId = channel.uploadsPlaylistId;
    if (!uploadsPlaylistId) {
      const syncResult = await this.syncChannel(workspaceId, channelId, {
        includeUploads: false,
      });
      uploadsPlaylistId =
        (syncResult.channel['uploadsPlaylistId'] as string | undefined) ?? undefined;
    }

    if (!uploadsPlaylistId) {
      return {
        uploadsPlaylistId: null,
        items: [],
        totalResults: 0,
        pagesFetched: 0,
      };
    }

    return this.fetchUploadsPlaylistPages(
      workspaceId,
      channelId,
      uploadsPlaylistId,
      Math.min(50, Math.max(1, query.maxResults ?? 25)),
      1,
      query.pageToken,
    );
  }

  public async syncAllWorkspaceChannels(
    workspaceId: string,
    options: Partial<SyncChannelInput> = {},
    auditMeta: WorkspaceAuditContext = {},
  ): Promise<WorkspaceChannelSyncAllResult> {
    const activeChannels = await this.channelRepo.listByWorkspace(workspaceId, false);
    const synced: WorkspaceChannelSyncAllResult['synced'] = [];
    const failed: WorkspaceChannelSyncAllResult['failed'] = [];

    for (const ch of activeChannels) {
      const channelId = String(ch._id);
      try {
        const res = await this.syncChannel(workspaceId, channelId, options, auditMeta);
        synced.push({
          channelId,
          youtubeChannelId: ch.youtubeChannelId,
          uploadsDiscovered: res.uploads.items.length,
        });
      } catch (err) {
        logger.warn(
          { err, workspaceId, channelId, youtubeChannelId: ch.youtubeChannelId },
          'Workspace channel sync failed cleanly for single channel',
        );
        failed.push({
          channelId,
          youtubeChannelId: ch.youtubeChannelId,
          error: err instanceof Error ? err.message : 'Channel sync failed',
        });
      }
    }

    return { synced, failed };
  }

  private async fetchUploadsPlaylistPages(
    workspaceId: string,
    channelId: string,
    uploadsPlaylistId: string,
    maxResults: number,
    maxPages: number,
    initialPageToken?: string,
  ): Promise<UploadsPlaylistResult> {
    const items: UploadsPlaylistItemDto[] = [];
    let currentPageToken = initialPageToken;
    let nextPageToken: string | undefined;
    let totalResults = 0;
    let pagesFetched = 0;

    for (let page = 0; page < maxPages; page += 1) {
      try {
        const res = await this.ytClient.get<RawYouTubePlaylistItemsResponse>({
          surface: 'data',
          path: '/playlistItems',
          query: {
            part: 'snippet,contentDetails',
            playlistId: uploadsPlaylistId,
            maxResults,
            pageToken: currentPageToken,
          },
          workspaceId,
          channelId,
          quotaCost: QuotaConstants.COST_READ_LIST,
        });

        pagesFetched += 1;
        totalResults = res.data.pageInfo?.totalResults ?? totalResults;

        for (const rawItem of res.data.items ?? []) {
          const videoId =
            rawItem.contentDetails?.videoId ?? rawItem.snippet?.resourceId?.videoId;
          if (!videoId) continue;

          const thumbs = rawItem.snippet?.thumbnails;
          items.push({
            playlistItemId: rawItem.id ?? videoId,
            videoId,
            title: rawItem.snippet?.title ?? 'Untitled Video',
            description: rawItem.snippet?.description ?? '',
            publishedAt:
              rawItem.contentDetails?.videoPublishedAt ?? rawItem.snippet?.publishedAt,
            thumbnailUrl: thumbs?.high?.url ?? thumbs?.medium?.url ?? thumbs?.default?.url,
            position: rawItem.snippet?.position ?? items.length,
          });
        }

        nextPageToken = res.data.nextPageToken;
        if (!nextPageToken) {
          break;
        }
        currentPageToken = nextPageToken;
      } catch (err) {
        if (err instanceof YouTubeApiError && err.statusCode === 404) {
          // Brand-new YouTube channels without uploaded videos occasionally return playlistNotFound
          return {
            uploadsPlaylistId,
            items,
            totalResults: items.length,
            pagesFetched,
          };
        }
        throw err;
      }
    }

    return {
      uploadsPlaylistId,
      items,
      nextPageToken,
      totalResults: Math.max(totalResults, items.length),
      pagesFetched,
    };
  }
}

export const channelSyncService = new ChannelSyncService();
