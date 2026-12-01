import {
  AuditAction,
  AuditTarget,
  QuotaConstants,
  YOUTUBE_THUMBNAIL_MAX_BYTES,
  type ThumbnailMimeType,
} from '@yt-studio/shared';
import { BadRequestError, NotFoundError, YouTubeApiError } from '../errors/app-error.js';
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
  youTubeClientService,
  type YouTubeClientService,
} from './youtube-client.service.js';

interface RawThumbnailSizeEntry {
  url?: string;
  width?: number;
  height?: number;
}

interface RawYouTubeThumbnailSetResponse {
  kind?: string;
  etag?: string;
  items?: Array<{
    maxres?: RawThumbnailSizeEntry;
    standard?: RawThumbnailSizeEntry;
    high?: RawThumbnailSizeEntry;
    medium?: RawThumbnailSizeEntry;
    default?: RawThumbnailSizeEntry;
  }>;
}

export interface InspectedThumbnailImage {
  mimeType: ThumbnailMimeType;
  bytes: number;
  width?: number;
  height?: number;
}

export interface UploadThumbnailResult {
  video: Record<string, unknown>;
  thumbnailUrl?: string;
  thumbnailStorageKey?: string;
  mimeType: ThumbnailMimeType;
  bytes: number;
  dimensions?: { width: number; height: number };
  syncedToYouTube: boolean;
  quotaUnitsCharged: number;
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function parseJpegDimensions(buffer: Buffer): { width: number; height: number } | undefined {
  let offset = 2;
  while (offset + 8 < buffer.length) {
    if (buffer[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = buffer[offset + 1];
    if (marker === undefined) break;

    // SOF0 (0xC0) or SOF2 (0xC2) markers store image dimensions
    if (marker === 0xc0 || marker === 0xc2) {
      const height = buffer.readUInt16BE(offset + 5);
      const width = buffer.readUInt16BE(offset + 7);
      if (width > 0 && height > 0) {
        return { width, height };
      }
      return undefined;
    }

    if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }

    const segmentLength = buffer.readUInt16BE(offset + 2);
    if (segmentLength < 2) break;
    offset += 2 + segmentLength;
  }
  return undefined;
}

/**
 * Verifies thumbnail image magic bytes (PNG/JPEG), enforces YouTube's 2 MiB limit,
 * and extracts pixel dimensions when present in IHDR / SOF headers.
 */
export function inspectThumbnailImage(
  buffer: Buffer,
  declaredMimeType?: string,
): InspectedThumbnailImage {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new BadRequestError('Thumbnail image payload cannot be empty');
  }

  if (buffer.length > YOUTUBE_THUMBNAIL_MAX_BYTES) {
    throw new BadRequestError(
      `Thumbnail size (${buffer.length} bytes) exceeds YouTube maximum limit of ${YOUTUBE_THUMBNAIL_MAX_BYTES} bytes (2 MiB)`,
    );
  }

  let detectedMime: ThumbnailMimeType | undefined;
  let width: number | undefined;
  let height: number | undefined;

  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    detectedMime = 'image/png';
    if (buffer.length >= 24 && buffer.subarray(12, 16).toString('ascii') === 'IHDR') {
      width = buffer.readUInt32BE(16);
      height = buffer.readUInt32BE(20);
    }
  } else if (
    buffer.length >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  ) {
    detectedMime = 'image/jpeg';
    const dims = parseJpegDimensions(buffer);
    if (dims) {
      width = dims.width;
      height = dims.height;
    }
  }

  if (!detectedMime) {
    throw new BadRequestError(
      'Invalid thumbnail image format: only valid JPEG or PNG images are supported by YouTube',
    );
  }

  const normalizedDeclared = declaredMimeType?.toLowerCase().replace('image/jpg', 'image/jpeg');
  if (
    normalizedDeclared &&
    (normalizedDeclared === 'image/jpeg' || normalizedDeclared === 'image/png') &&
    normalizedDeclared !== detectedMime
  ) {
    throw new BadRequestError(
      `Declared Content-Type '${normalizedDeclared}' does not match image signature '${detectedMime}'`,
    );
  }

  return {
    mimeType: detectedMime,
    bytes: buffer.length,
    width,
    height,
  };
}

function resolveBestThumbnailUrl(
  item?: NonNullable<RawYouTubeThumbnailSetResponse['items']>[number],
): string | undefined {
  if (!item) return undefined;
  return (
    item.maxres?.url ??
    item.standard?.url ??
    item.high?.url ??
    item.medium?.url ??
    item.default?.url
  );
}

function serializeVideo(doc: IVideoDocument): Record<string, unknown> {
  return (typeof doc.toJSON === 'function' ? doc.toJSON() : doc) as Record<string, unknown>;
}

export class VideoThumbnailService {
  private readonly videos: IVideoRepository;
  private readonly ytClient: YouTubeClientService;
  private readonly cache: VideoCacheService;
  private readonly audit: IAuditService;

  constructor(deps?: {
    videoRepo?: IVideoRepository;
    ytClient?: YouTubeClientService;
    videoCache?: VideoCacheService;
    audit?: IAuditService;
  }) {
    this.videos = deps?.videoRepo ?? videoRepository;
    this.ytClient = deps?.ytClient ?? youTubeClientService;
    this.cache = deps?.videoCache ?? videoCacheService;
    this.audit = deps?.audit ?? auditService;
  }

  public async uploadThumbnail(
    workspaceId: string,
    videoId: string,
    params: {
      imageBuffer: Buffer;
      declaredMimeType?: string;
      thumbnailStorageKey?: string;
      syncToYouTube?: boolean;
    },
    auditContext?: WorkspaceAuditContext,
  ): Promise<UploadThumbnailResult> {
    const inspected = inspectThumbnailImage(params.imageBuffer, params.declaredMimeType);

    const videoDoc = await this.videos.findByIdInWorkspace(workspaceId, videoId);
    if (!videoDoc) {
      throw new NotFoundError('Video not found in workspace');
    }

    let thumbnailUrl = videoDoc.assets.thumbnailUrl;
    let syncedToYouTube = false;
    let quotaUnitsCharged = 0;
    let nextEtag = videoDoc.etag;
    let nextSyncedAt = videoDoc.lastSyncedAt;

    if (videoDoc.youtubeVideoId && params.syncToYouTube !== false) {
      const response = await this.ytClient.post<RawYouTubeThumbnailSetResponse>({
        surface: 'upload',
        path: '/thumbnails/set',
        query: {
          videoId: videoDoc.youtubeVideoId,
          uploadType: 'media',
        },
        headers: {
          'Content-Type': inspected.mimeType,
          'Content-Length': String(inspected.bytes),
        },
        rawBody: new Uint8Array(params.imageBuffer),
        workspaceId,
        channelId: videoDoc.channelId,
        quotaCost: QuotaConstants.COST_MUTATION,
      });

      const resolvedUrl = resolveBestThumbnailUrl(response.data.items?.[0]);
      if (!resolvedUrl) {
        throw new YouTubeApiError('YouTube thumbnails.set did not return a thumbnail URL', 502);
      }

      thumbnailUrl = resolvedUrl;
      syncedToYouTube = true;
      quotaUnitsCharged = QuotaConstants.COST_MUTATION;
      nextEtag = response.data.etag ?? videoDoc.etag;
      nextSyncedAt = new Date();
    }

    const updated = await this.videos.updateUploadSessionState(workspaceId, videoId, {
      assets: {
        ...(thumbnailUrl ? { thumbnailUrl } : {}),
        ...(params.thumbnailStorageKey
          ? { thumbnailStorageKey: params.thumbnailStorageKey }
          : {}),
      },
      ...(nextEtag !== undefined ? { etag: nextEtag } : {}),
      ...(nextSyncedAt !== undefined ? { lastSyncedAt: nextSyncedAt } : {}),
    });

    const serialized = serializeVideo(updated ?? videoDoc);
    await this.cache.invalidateVideo(workspaceId, videoId, videoDoc.youtubeVideoId);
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
        thumbnailUrl: videoDoc.assets.thumbnailUrl,
        thumbnailStorageKey: videoDoc.assets.thumbnailStorageKey,
      },
      newState: {
        thumbnailUrl,
        thumbnailStorageKey: params.thumbnailStorageKey ?? videoDoc.assets.thumbnailStorageKey,
      },
      metadata: {
        event: 'VIDEO_THUMBNAIL_UPDATED',
        mimeType: inspected.mimeType,
        bytes: inspected.bytes,
        syncedToYouTube,
        quotaUnitsCharged,
      },
    });

    logger.info(
      {
        workspaceId,
        videoId,
        mimeType: inspected.mimeType,
        bytes: inspected.bytes,
        syncedToYouTube,
        quotaUnitsCharged,
      },
      'Updated video thumbnail',
    );

    return {
      video: serialized,
      thumbnailUrl,
      thumbnailStorageKey: params.thumbnailStorageKey ?? videoDoc.assets.thumbnailStorageKey,
      mimeType: inspected.mimeType,
      bytes: inspected.bytes,
      ...(inspected.width && inspected.height
        ? { dimensions: { width: inspected.width, height: inspected.height } }
        : {}),
      syncedToYouTube,
      quotaUnitsCharged,
    };
  }
}

export const videoThumbnailService = new VideoThumbnailService();
