import {
  AuditAction,
  AuditTarget,
  PrivacyStatus,
  QuotaConstants,
  YOUTUBE_VIDEO_ID_REGEX,
  type AddPlaylistItemRequestInput,
  type CreatePlaylistRequestInput,
  type ListPlaylistsQueryInput,
  type PlaylistItemEntry,
  type ReorderPlaylistItemRequestInput,
  type SyncPlaylistsRequestInput,
  type UpdatePlaylistRequestInput,
} from '@yt-studio/shared';
import {
  BadRequestError,
  NotFoundError,
  YouTubeApiError,
} from '../errors/app-error.js';
import { logger } from '../logger/index.js';
import { type IPlaylistDocument } from '../models/playlist.model.js';
import {
  channelRepository,
  type IChannelRepository,
} from '../repositories/channel.repository.js';
import {
  playlistRepository,
  type IPlaylistRepository,
} from '../repositories/playlist.repository.js';
import {
  videoRepository,
  type IVideoRepository,
} from '../repositories/video.repository.js';
import { auditService, type IAuditService } from './audit.service.js';
import { videoCacheService, type VideoCacheService } from './video-cache.service.js';
import { type WorkspaceAuditContext } from './workspace.service.js';
import {
  youTubeClientService,
  type YouTubeClientService,
} from './youtube-client.service.js';

const DEFAULT_PLAYLIST_SYNC_MAX_PAGES = 10;
const DEFAULT_PLAYLIST_SYNC_PAGE_SIZE = 50;

interface RawYouTubePlaylistItemResource {
  id?: string;
  snippet?: {
    title?: string;
    publishedAt?: string;
    position?: number;
    resourceId?: {
      kind?: string;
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
}

interface RawYouTubePlaylistResource {
  id?: string;
  etag?: string;
  snippet?: {
    title?: string;
    description?: string;
    publishedAt?: string;
    thumbnails?: {
      maxres?: { url?: string };
      standard?: { url?: string };
      high?: { url?: string };
      medium?: { url?: string };
      default?: { url?: string };
    };
  };
  status?: {
    privacyStatus?: string;
  };
  contentDetails?: {
    itemCount?: number;
  };
}

interface RawYouTubePlaylistsListResponse {
  nextPageToken?: string;
  items?: RawYouTubePlaylistResource[];
}

interface RawYouTubePlaylistItemsListResponse {
  nextPageToken?: string;
  items?: RawYouTubePlaylistItemResource[];
}

export type SerializedPlaylist = Record<string, unknown>;

export interface SyncPlaylistsResult {
  channelId: string;
  youtubeChannelId: string;
  syncedCount: number;
  pagesFetched: number;
  quotaUnitsEstimated: number;
  playlists: SerializedPlaylist[];
}

export interface ListPlaylistsResult {
  playlists: SerializedPlaylist[];
  pagination: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}

function normalizePrivacyStatus(raw?: string): PrivacyStatus {
  if (raw === PrivacyStatus.PUBLIC) return PrivacyStatus.PUBLIC;
  if (raw === PrivacyStatus.UNLISTED) return PrivacyStatus.UNLISTED;
  return PrivacyStatus.PRIVATE;
}

function parseOptionalDate(raw?: string): Date | undefined {
  if (!raw) return undefined;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

function resolvePlaylistThumbnail(
  thumbnails?: NonNullable<RawYouTubePlaylistResource['snippet']>['thumbnails'],
): string | undefined {
  return (
    thumbnails?.maxres?.url ??
    thumbnails?.standard?.url ??
    thumbnails?.high?.url ??
    thumbnails?.medium?.url ??
    thumbnails?.default?.url
  );
}

function toSerializedPlaylist(doc: IPlaylistDocument): SerializedPlaylist {
  const json = typeof doc.toJSON === 'function' ? doc.toJSON() : doc;
  return json as SerializedPlaylist;
}

function clampPosition(desiredPosition: number, maxLength: number): number {
  if (maxLength <= 0) return 0;
  return Math.max(0, Math.min(desiredPosition, maxLength - 1));
}

function reindexItems(items: PlaylistItemEntry[]): PlaylistItemEntry[] {
  return items.map((item, idx) => ({
    ...item,
    position: idx,
  }));
}

export class PlaylistService {
  private readonly channels: IChannelRepository;
  private readonly playlists: IPlaylistRepository;
  private readonly videos: IVideoRepository;
  private readonly ytClient: YouTubeClientService;
  private readonly cache: VideoCacheService;
  private readonly audit: IAuditService;

  constructor(deps?: {
    channelRepo?: IChannelRepository;
    playlistRepo?: IPlaylistRepository;
    videoRepo?: IVideoRepository;
    ytClient?: YouTubeClientService;
    videoCache?: VideoCacheService;
    audit?: IAuditService;
  }) {
    this.channels = deps?.channelRepo ?? channelRepository;
    this.playlists = deps?.playlistRepo ?? playlistRepository;
    this.videos = deps?.videoRepo ?? videoRepository;
    this.ytClient = deps?.ytClient ?? youTubeClientService;
    this.cache = deps?.videoCache ?? videoCacheService;
    this.audit = deps?.audit ?? auditService;
  }

  private async fetchPlaylistItems(
    workspaceId: string,
    channelId: string,
    youtubePlaylistId: string,
    maxPages: number,
    pageSize: number,
  ): Promise<{ items: PlaylistItemEntry[]; pagesFetched: number; quotaUnits: number }> {
    const items: PlaylistItemEntry[] = [];
    let pageToken: string | undefined;
    let pagesFetched = 0;
    let quotaUnits = 0;

    for (let page = 0; page < maxPages; page += 1) {
      const response = await this.ytClient.get<RawYouTubePlaylistItemsListResponse>({
        surface: 'data',
        path: '/playlistItems',
        query: {
          part: 'snippet,contentDetails',
          playlistId: youtubePlaylistId,
          maxResults: String(pageSize),
          ...(pageToken ? { pageToken } : {}),
        },
        workspaceId,
        channelId,
        quotaCost: QuotaConstants.COST_READ_LIST,
      });

      pagesFetched += 1;
      quotaUnits += QuotaConstants.COST_READ_LIST;

      for (const rawItem of response.data.items ?? []) {
        const ytVideoId =
          rawItem.contentDetails?.videoId ?? rawItem.snippet?.resourceId?.videoId;
        if (!rawItem.id || !ytVideoId || !YOUTUBE_VIDEO_ID_REGEX.test(ytVideoId)) {
          continue;
        }
        items.push({
          playlistItemId: rawItem.id,
          youtubeVideoId: ytVideoId,
          title: rawItem.snippet?.title?.trim().slice(0, 150),
          position:
            typeof rawItem.snippet?.position === 'number'
              ? Math.max(0, rawItem.snippet.position)
              : items.length,
          publishedAt: parseOptionalDate(
            rawItem.contentDetails?.videoPublishedAt ?? rawItem.snippet?.publishedAt,
          ),
          thumbnailUrl:
            rawItem.snippet?.thumbnails?.high?.url ??
            rawItem.snippet?.thumbnails?.medium?.url ??
            rawItem.snippet?.thumbnails?.default?.url,
        });
      }

      pageToken = response.data.nextPageToken;
      if (!pageToken) {
        break;
      }
    }

    items.sort((a, b) => a.position - b.position);
    return { items, pagesFetched, quotaUnits };
  }

  private async syncLocalVideoPlaylistMembership(
    workspaceId: string,
    youtubeVideoId: string,
    youtubePlaylistId: string,
    action: 'add' | 'remove',
  ): Promise<void> {
    const videoDoc = await this.videos.findByYouTubeIdInWorkspace(workspaceId, youtubeVideoId);
    if (!videoDoc) {
      return;
    }

    const currentIds = new Set(videoDoc.metadata.playlistIds ?? []);
    if (action === 'add') {
      currentIds.add(youtubePlaylistId);
    } else {
      currentIds.delete(youtubePlaylistId);
    }
    videoDoc.metadata.playlistIds = Array.from(currentIds);
    await videoDoc.save();
    await this.cache.invalidateVideo(workspaceId, String(videoDoc._id), youtubeVideoId);
  }

  public async syncChannelPlaylists(
    workspaceId: string,
    input: SyncPlaylistsRequestInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<SyncPlaylistsResult> {
    const channel = await this.channels.findByIdInWorkspace(workspaceId, input.channelId);
    if (!channel) {
      throw new NotFoundError('YouTube channel not found in workspace');
    }

    const maxPages = input.maxPages ?? DEFAULT_PLAYLIST_SYNC_MAX_PAGES;
    const pageSize = input.maxResultsPerPage ?? DEFAULT_PLAYLIST_SYNC_PAGE_SIZE;

    let pageToken: string | undefined;
    let pagesFetched = 0;
    let quotaUnitsEstimated = 0;
    const syncedPlaylists: SerializedPlaylist[] = [];

    for (let page = 0; page < maxPages; page += 1) {
      const response = await this.ytClient.get<RawYouTubePlaylistsListResponse>({
        surface: 'data',
        path: '/playlists',
        query: {
          part: 'snippet,status,contentDetails',
          channelId: channel.youtubeChannelId,
          maxResults: String(pageSize),
          ...(pageToken ? { pageToken } : {}),
        },
        workspaceId,
        channelId: input.channelId,
        quotaCost: QuotaConstants.COST_READ_LIST,
      });

      pagesFetched += 1;
      quotaUnitsEstimated += QuotaConstants.COST_READ_LIST;

      const syncedAt = new Date();
      for (const raw of response.data.items ?? []) {
        if (!raw.id) {
          continue;
        }

        let items: PlaylistItemEntry[] | undefined;
        if (input.includeItems !== false) {
          const itemFetch = await this.fetchPlaylistItems(
            workspaceId,
            input.channelId,
            raw.id,
            maxPages,
            pageSize,
          );
          items = itemFetch.items;
          pagesFetched += itemFetch.pagesFetched;
          quotaUnitsEstimated += itemFetch.quotaUnits;
        }

        const rawTitle = raw.snippet?.title?.trim() ?? '';
        const saved = await this.playlists.upsertPlaylist({
          workspaceId,
          channelId: input.channelId,
          youtubePlaylistId: raw.id,
          title: (rawTitle.length > 0 ? rawTitle : 'Untitled Playlist').slice(0, 150),
          description: (raw.snippet?.description ?? '').slice(0, 5000),
          privacyStatus: normalizePrivacyStatus(raw.status?.privacyStatus),
          itemCount:
            typeof raw.contentDetails?.itemCount === 'number'
              ? Math.max(0, raw.contentDetails.itemCount)
              : (items?.length ?? 0),
          thumbnailUrl: resolvePlaylistThumbnail(raw.snippet?.thumbnails),
          ...(items !== undefined ? { items } : {}),
          publishedAt: parseOptionalDate(raw.snippet?.publishedAt),
          etag: raw.etag,
          lastSyncedAt: syncedAt,
        });

        syncedPlaylists.push(toSerializedPlaylist(saved));
      }

      pageToken = response.data.nextPageToken;
      if (!pageToken) {
        break;
      }
    }

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.UPDATE,
      targetType: AuditTarget.CHANNEL,
      targetId: input.channelId,
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      newState: {
        channelId: input.channelId,
        syncedCount: syncedPlaylists.length,
        pagesFetched,
        quotaUnitsEstimated,
      },
      metadata: { event: 'PLAYLISTS_SYNCED' },
    });

    logger.info(
      {
        workspaceId,
        channelId: input.channelId,
        syncedCount: syncedPlaylists.length,
        pagesFetched,
        quotaUnitsEstimated,
      },
      'Completed YouTube playlists sync',
    );

    return {
      channelId: input.channelId,
      youtubeChannelId: channel.youtubeChannelId,
      syncedCount: syncedPlaylists.length,
      pagesFetched,
      quotaUnitsEstimated,
      playlists: syncedPlaylists,
    };
  }

  public async listPlaylists(
    workspaceId: string,
    query: ListPlaylistsQueryInput,
  ): Promise<ListPlaylistsResult> {
    const result = await this.playlists.listByWorkspace(workspaceId, {
      channelId: query.channelId,
      privacyStatus: query.privacyStatus,
      search: query.search,
      page: query.page,
      limit: query.limit,
    });

    return {
      playlists: result.data.map(toSerializedPlaylist),
      pagination: {
        total: result.total,
        page: result.page,
        limit: result.limit,
        totalPages: result.totalPages,
      },
    };
  }

  public async getPlaylist(
    workspaceId: string,
    playlistId: string,
  ): Promise<SerializedPlaylist> {
    const playlist = await this.playlists.findByIdInWorkspace(workspaceId, playlistId);
    if (!playlist) {
      throw new NotFoundError('Playlist not found in workspace');
    }
    return toSerializedPlaylist(playlist);
  }

  public async createPlaylist(
    workspaceId: string,
    input: CreatePlaylistRequestInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<SerializedPlaylist> {
    const channel = await this.channels.findByIdInWorkspace(workspaceId, input.channelId);
    if (!channel) {
      throw new NotFoundError('YouTube channel not found in workspace');
    }

    const response = await this.ytClient.post<RawYouTubePlaylistResource>({
      surface: 'data',
      path: '/playlists',
      query: { part: 'snippet,status,contentDetails' },
      body: {
        snippet: {
          title: input.title,
          description: input.description ?? '',
          ...(input.defaultLanguage ? { defaultLanguage: input.defaultLanguage } : {}),
        },
        status: {
          privacyStatus: input.privacyStatus ?? PrivacyStatus.PRIVATE,
        },
      },
      workspaceId,
      channelId: input.channelId,
      quotaCost: QuotaConstants.COST_MUTATION,
    });

    const createdRemote = response.data;
    if (!createdRemote.id) {
      throw new YouTubeApiError('YouTube API did not return created playlist ID', 502);
    }

    const saved = await this.playlists.upsertPlaylist({
      workspaceId,
      channelId: input.channelId,
      youtubePlaylistId: createdRemote.id,
      title: createdRemote.snippet?.title?.trim() || input.title,
      description: createdRemote.snippet?.description ?? input.description ?? '',
      privacyStatus: normalizePrivacyStatus(
        createdRemote.status?.privacyStatus ?? input.privacyStatus,
      ),
      itemCount: createdRemote.contentDetails?.itemCount ?? 0,
      thumbnailUrl: resolvePlaylistThumbnail(createdRemote.snippet?.thumbnails),
      items: [],
      publishedAt: parseOptionalDate(createdRemote.snippet?.publishedAt),
      etag: createdRemote.etag,
      lastSyncedAt: new Date(),
    });

    const playlistId = String(saved._id);
    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.CREATE,
      targetType: AuditTarget.CHANNEL,
      targetId: playlistId,
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      newState: {
        channelId: input.channelId,
        youtubePlaylistId: saved.youtubePlaylistId,
        title: saved.title,
        privacyStatus: saved.privacyStatus,
      },
      metadata: { event: 'PLAYLIST_CREATED' },
    });

    return toSerializedPlaylist(saved);
  }

  public async updatePlaylist(
    workspaceId: string,
    playlistId: string,
    input: UpdatePlaylistRequestInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<SerializedPlaylist> {
    const existing = await this.playlists.findByIdInWorkspace(workspaceId, playlistId);
    if (!existing) {
      throw new NotFoundError('Playlist not found in workspace');
    }

    const nextTitle = input.title ?? existing.title;
    const nextDescription = input.description ?? existing.description;
    const nextPrivacy = input.privacyStatus ?? existing.privacyStatus;

    const response = await this.ytClient.put<RawYouTubePlaylistResource>({
      surface: 'data',
      path: '/playlists',
      query: { part: 'snippet,status' },
      body: {
        id: existing.youtubePlaylistId,
        snippet: {
          title: nextTitle,
          description: nextDescription,
        },
        status: {
          privacyStatus: nextPrivacy,
        },
      },
      workspaceId,
      channelId: existing.channelId,
      quotaCost: QuotaConstants.COST_MUTATION,
    });

    const updated = await this.playlists.updatePlaylistInWorkspace(workspaceId, playlistId, {
      title: response.data.snippet?.title?.trim() || nextTitle,
      description: response.data.snippet?.description ?? nextDescription,
      privacyStatus: normalizePrivacyStatus(
        response.data.status?.privacyStatus ?? nextPrivacy,
      ),
      etag: response.data.etag ?? existing.etag,
      lastSyncedAt: new Date(),
    });

    if (!updated) {
      throw new NotFoundError('Playlist not found in workspace');
    }

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.UPDATE,
      targetType: AuditTarget.CHANNEL,
      targetId: playlistId,
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      previousState: {
        title: existing.title,
        privacyStatus: existing.privacyStatus,
      },
      newState: {
        title: updated.title,
        privacyStatus: updated.privacyStatus,
      },
      metadata: { event: 'PLAYLIST_UPDATED' },
    });

    return toSerializedPlaylist(updated);
  }

  public async addItemToPlaylist(
    workspaceId: string,
    playlistId: string,
    input: AddPlaylistItemRequestInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<SerializedPlaylist> {
    const playlist = await this.playlists.findByIdInWorkspace(workspaceId, playlistId);
    if (!playlist) {
      throw new NotFoundError('Playlist not found in workspace');
    }

    let ytVideoId = input.youtubeVideoId;
    if (!ytVideoId && input.videoId) {
      const localVideo = await this.videos.findByIdInWorkspace(workspaceId, input.videoId);
      if (!localVideo) {
        throw new NotFoundError('Video not found in workspace');
      }
      if (!localVideo.youtubeVideoId) {
        throw new BadRequestError(
          'Local video has not been uploaded or synced with YouTube yet',
        );
      }
      ytVideoId = localVideo.youtubeVideoId;
    }

    if (!ytVideoId) {
      throw new BadRequestError('Unable to resolve YouTube video ID for playlist item');
    }

    const response = await this.ytClient.post<RawYouTubePlaylistItemResource>({
      surface: 'data',
      path: '/playlistItems',
      query: { part: 'snippet,contentDetails' },
      body: {
        snippet: {
          playlistId: playlist.youtubePlaylistId,
          resourceId: {
            kind: 'youtube#video',
            videoId: ytVideoId,
          },
          ...(input.position !== undefined ? { position: input.position } : {}),
        },
      },
      workspaceId,
      channelId: playlist.channelId,
      quotaCost: QuotaConstants.COST_MUTATION,
    });

    const createdItemId = response.data.id;
    if (!createdItemId) {
      throw new YouTubeApiError('YouTube API did not return created playlist item ID', 502);
    }

    const currentItems = [...playlist.items];
    const insertIndex =
      input.position !== undefined
        ? Math.max(0, Math.min(input.position, currentItems.length))
        : currentItems.length;

    const entry: PlaylistItemEntry = {
      playlistItemId: createdItemId,
      youtubeVideoId: ytVideoId,
      title: response.data.snippet?.title?.trim().slice(0, 150),
      position: insertIndex,
      publishedAt: parseOptionalDate(
        response.data.contentDetails?.videoPublishedAt ?? response.data.snippet?.publishedAt,
      ),
      thumbnailUrl:
        response.data.snippet?.thumbnails?.high?.url ??
        response.data.snippet?.thumbnails?.medium?.url ??
        response.data.snippet?.thumbnails?.default?.url,
    };

    currentItems.splice(insertIndex, 0, entry);
    const normalizedItems = reindexItems(currentItems);

    const updated = await this.playlists.updatePlaylistInWorkspace(workspaceId, playlistId, {
      items: normalizedItems,
      itemCount: normalizedItems.length,
      lastSyncedAt: new Date(),
    });

    await this.syncLocalVideoPlaylistMembership(
      workspaceId,
      ytVideoId,
      playlist.youtubePlaylistId,
      'add',
    );

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.UPDATE,
      targetType: AuditTarget.CHANNEL,
      targetId: playlistId,
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      newState: {
        playlistItemId: createdItemId,
        youtubeVideoId: ytVideoId,
        position: insertIndex,
      },
      metadata: { event: 'PLAYLIST_ITEM_ADDED' },
    });

    return toSerializedPlaylist(updated ?? playlist);
  }

  public async reorderPlaylistItem(
    workspaceId: string,
    playlistId: string,
    playlistItemId: string,
    input: ReorderPlaylistItemRequestInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<SerializedPlaylist> {
    const playlist = await this.playlists.findByIdInWorkspace(workspaceId, playlistId);
    if (!playlist) {
      throw new NotFoundError('Playlist not found in workspace');
    }

    const currentIndex = playlist.items.findIndex(
      (item) => item.playlistItemId === playlistItemId,
    );
    if (currentIndex === -1) {
      throw new NotFoundError('Playlist item not found in playlist');
    }

    const targetItem = playlist.items[currentIndex];
    if (!targetItem) {
      throw new NotFoundError('Playlist item not found in playlist');
    }

    const targetPosition = clampPosition(input.position, playlist.items.length);

    await this.ytClient.put<RawYouTubePlaylistItemResource>({
      surface: 'data',
      path: '/playlistItems',
      query: { part: 'snippet' },
      body: {
        id: playlistItemId,
        snippet: {
          playlistId: playlist.youtubePlaylistId,
          resourceId: {
            kind: 'youtube#video',
            videoId: targetItem.youtubeVideoId,
          },
          position: targetPosition,
        },
      },
      workspaceId,
      channelId: playlist.channelId,
      quotaCost: QuotaConstants.COST_MUTATION,
    });

    const nextItems = [...playlist.items];
    const [removed] = nextItems.splice(currentIndex, 1);
    if (removed) {
      nextItems.splice(targetPosition, 0, removed);
    }
    const normalized = reindexItems(nextItems);

    const updated = await this.playlists.updatePlaylistInWorkspace(workspaceId, playlistId, {
      items: normalized,
      itemCount: normalized.length,
      lastSyncedAt: new Date(),
    });

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.UPDATE,
      targetType: AuditTarget.CHANNEL,
      targetId: playlistId,
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      previousState: { playlistItemId, position: currentIndex },
      newState: { playlistItemId, position: targetPosition },
      metadata: { event: 'PLAYLIST_ITEM_REORDERED' },
    });

    return toSerializedPlaylist(updated ?? playlist);
  }

  public async removePlaylistItem(
    workspaceId: string,
    playlistId: string,
    playlistItemId: string,
    auditContext?: WorkspaceAuditContext,
  ): Promise<SerializedPlaylist> {
    const playlist = await this.playlists.findByIdInWorkspace(workspaceId, playlistId);
    if (!playlist) {
      throw new NotFoundError('Playlist not found in workspace');
    }

    const existingItem = playlist.items.find(
      (item) => item.playlistItemId === playlistItemId,
    );
    if (!existingItem) {
      throw new NotFoundError('Playlist item not found in playlist');
    }

    await this.ytClient.delete({
      surface: 'data',
      path: '/playlistItems',
      query: { id: playlistItemId },
      workspaceId,
      channelId: playlist.channelId,
      quotaCost: QuotaConstants.COST_MUTATION,
    });

    const remaining = reindexItems(
      playlist.items.filter((item) => item.playlistItemId !== playlistItemId),
    );

    const updated = await this.playlists.updatePlaylistInWorkspace(workspaceId, playlistId, {
      items: remaining,
      itemCount: remaining.length,
      lastSyncedAt: new Date(),
    });

    await this.syncLocalVideoPlaylistMembership(
      workspaceId,
      existingItem.youtubeVideoId,
      playlist.youtubePlaylistId,
      'remove',
    );

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.UPDATE,
      targetType: AuditTarget.CHANNEL,
      targetId: playlistId,
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      previousState: {
        playlistItemId,
        youtubeVideoId: existingItem.youtubeVideoId,
      },
      newState: { itemCount: remaining.length },
      metadata: { event: 'PLAYLIST_ITEM_REMOVED' },
    });

    return toSerializedPlaylist(updated ?? playlist);
  }

  public async deletePlaylist(
    workspaceId: string,
    playlistId: string,
    auditContext?: WorkspaceAuditContext,
  ): Promise<{ id: string; youtubePlaylistId: string; deleted: boolean }> {
    const playlist = await this.playlists.findByIdInWorkspace(workspaceId, playlistId);
    if (!playlist) {
      throw new NotFoundError('Playlist not found in workspace');
    }

    await this.ytClient.delete({
      surface: 'data',
      path: '/playlists',
      query: { id: playlist.youtubePlaylistId },
      workspaceId,
      channelId: playlist.channelId,
      quotaCost: QuotaConstants.COST_MUTATION,
    });

    await this.playlists.softDeleteInWorkspace(workspaceId, playlistId);

    for (const item of playlist.items) {
      await this.syncLocalVideoPlaylistMembership(
        workspaceId,
        item.youtubeVideoId,
        playlist.youtubePlaylistId,
        'remove',
      );
    }

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.DELETE,
      targetType: AuditTarget.CHANNEL,
      targetId: playlistId,
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      previousState: {
        youtubePlaylistId: playlist.youtubePlaylistId,
        title: playlist.title,
      },
      metadata: { event: 'PLAYLIST_DELETED' },
    });

    return {
      id: playlistId,
      youtubePlaylistId: playlist.youtubePlaylistId,
      deleted: true,
    };
  }
}

export const playlistService = new PlaylistService();
