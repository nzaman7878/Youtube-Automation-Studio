import {
  AuditAction,
  AuditTarget,
  PrivacyStatus,
  QuotaConstants,
  VideoPipelineStatus,
  type InitiateResumableUploadInput,
  type ResumableUploadState,
  type VideoMetadata,
} from '@yt-studio/shared';
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
  YouTubeApiError,
} from '../errors/app-error.js';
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
import { videoCacheService, type VideoCacheService } from './video-cache.service.js';
import { type WorkspaceAuditContext } from './workspace.service.js';
import {
  youTubeClientService,
  type YouTubeClientService,
} from './youtube-client.service.js';

export const YOUTUBE_CHUNK_ALIGNMENT_BYTES = 256 * 1024; // 256 KiB required by Google Resumable Upload
export const DEFAULT_UPLOAD_CHUNK_SIZE_BYTES = 8 * 1024 * 1024; // 8 MiB (32 * 256 KiB)

interface RawYouTubeUploadCompleteResponse {
  id?: string;
  etag?: string;
  snippet?: {
    title?: string;
    description?: string;
    publishedAt?: string;
    categoryId?: string;
    tags?: string[];
  };
  status?: {
    privacyStatus?: string;
    publishAt?: string;
  };
}

export interface InitiateUploadResult {
  videoId: string;
  channelId: string;
  sessionActive: boolean;
  totalBytes: number;
  uploadedBytes: number;
  chunkSizeBytes: number;
  progressPercent: number;
  mimeType: string;
}

export interface UploadChunkResult {
  videoId: string;
  completed: boolean;
  uploadedBytes: number;
  totalBytes: number;
  progressPercent: number;
  youtubeVideoId?: string;
  video?: Record<string, unknown>;
}

export interface UploadStatusProbeResult {
  videoId: string;
  sessionActive: boolean;
  status: ResumableUploadState['status'] | 'NONE';
  uploadedBytes: number;
  totalBytes: number;
  chunkSizeBytes: number;
  progressPercent: number;
  youtubeVideoId?: string;
}

/**
 * Parses Google Resumable Upload `Range: bytes=0-524287` header into the inclusive end byte offset.
 */
export function parseRangeLastByte(rangeHeader: string | null): number | undefined {
  if (!rangeHeader) {
    return undefined;
  }
  const match = /bytes=0-(\d+)/i.exec(rangeHeader.trim());
  if (!match || !match[1]) {
    return undefined;
  }
  const endByte = Number.parseInt(match[1], 10);
  return Number.isFinite(endByte) && endByte >= 0 ? endByte : undefined;
}

/**
 * Parses client `Content-Range: bytes start-end/total` header.
 */
export function parseContentRangeHeader(
  header?: string,
): { start: number; end: number; total: number } | undefined {
  if (!header) {
    return undefined;
  }
  const match = /^bytes\s+(\d+)-(\d+)\/(\d+)$/i.exec(header.trim());
  if (!match || !match[1] || !match[2] || !match[3]) {
    return undefined;
  }
  const start = Number.parseInt(match[1], 10);
  const end = Number.parseInt(match[2], 10);
  const total = Number.parseInt(match[3], 10);
  if ([start, end, total].some((n) => !Number.isFinite(n)) || end < start || end >= total) {
    return undefined;
  }
  return { start, end, total };
}

function normalizeChunkSizeBytes(requested?: number): number {
  if (!requested) {
    return DEFAULT_UPLOAD_CHUNK_SIZE_BYTES;
  }
  if (requested < YOUTUBE_CHUNK_ALIGNMENT_BYTES || requested % YOUTUBE_CHUNK_ALIGNMENT_BYTES !== 0) {
    throw new BadRequestError(
      `chunkSizeBytes must be a positive multiple of ${YOUTUBE_CHUNK_ALIGNMENT_BYTES} bytes (256 KiB)`,
    );
  }
  return requested;
}

function serializeVideo(doc: IVideoDocument): Record<string, unknown> {
  return (typeof doc.toJSON === 'function' ? doc.toJSON() : doc) as Record<string, unknown>;
}

export class VideoUploadService {
  private readonly channels: IChannelRepository;
  private readonly videos: IVideoRepository;
  private readonly ytClient: YouTubeClientService;
  private readonly cache: VideoCacheService;
  private readonly audit: IAuditService;

  constructor(deps?: {
    channelRepo?: IChannelRepository;
    videoRepo?: IVideoRepository;
    ytClient?: YouTubeClientService;
    videoCache?: VideoCacheService;
    audit?: IAuditService;
  }) {
    this.channels = deps?.channelRepo ?? channelRepository;
    this.videos = deps?.videoRepo ?? videoRepository;
    this.ytClient = deps?.ytClient ?? youTubeClientService;
    this.cache = deps?.videoCache ?? videoCacheService;
    this.audit = deps?.audit ?? auditService;
  }

  public async initiateResumableUpload(
    workspaceId: string,
    input: InitiateResumableUploadInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<InitiateUploadResult> {
    const chunkSizeBytes = normalizeChunkSizeBytes(input.chunkSizeBytes);
    let videoDoc: IVideoDocument | null = null;
    let resolvedChannelId = input.channelId;

    if (input.videoId) {
      videoDoc = await this.videos.findByIdInWorkspace(workspaceId, input.videoId);
      if (!videoDoc) {
        throw new NotFoundError('Video draft not found in workspace');
      }
      if (videoDoc.youtubeVideoId) {
        throw new ConflictError('Video has already been uploaded to YouTube');
      }
      resolvedChannelId = videoDoc.channelId;
    }

    if (!resolvedChannelId) {
      throw new BadRequestError('Channel ID is required to initiate video upload');
    }

    const channel = await this.channels.findByIdInWorkspace(workspaceId, resolvedChannelId);
    if (!channel) {
      throw new NotFoundError('YouTube channel not found in workspace');
    }

    const mergedMetadata: VideoMetadata = {
      title: input.title ?? videoDoc?.metadata.title ?? 'Untitled Video',
      description: input.description ?? videoDoc?.metadata.description ?? '',
      tags: input.tags ?? videoDoc?.metadata.tags ?? [],
      categoryId: input.categoryId ?? videoDoc?.metadata.categoryId ?? '27',
      privacyStatus:
        input.privacyStatus ?? videoDoc?.metadata.privacyStatus ?? PrivacyStatus.PRIVATE,
      scheduledPublishTime: input.scheduledPublishTime ?? videoDoc?.metadata.scheduledPublishTime,
      playlistIds: videoDoc?.metadata.playlistIds ?? [],
    };

    if (!videoDoc) {
      videoDoc = await this.videos.createDraftVideo({
        workspaceId,
        channelId: resolvedChannelId,
        status: VideoPipelineStatus.ASSET_PREPARATION,
        metadata: mergedMetadata,
      });
    }

    const videoId = String(videoDoc._id);

    const statusPayload: Record<string, unknown> = {
      privacyStatus: mergedMetadata.privacyStatus,
      selfDeclaredMadeForKids: input.madeForKids ?? false,
    };
    if (
      mergedMetadata.scheduledPublishTime &&
      mergedMetadata.privacyStatus === PrivacyStatus.PRIVATE
    ) {
      statusPayload['publishAt'] = mergedMetadata.scheduledPublishTime.toISOString();
    }

    // Resumable upload initiation reserves CRITICAL_UPLOAD quota (1,600 units)
    const response = await this.ytClient.post({
      surface: 'upload',
      path: '/videos',
      query: {
        uploadType: 'resumable',
        part: 'snippet,status',
        notifySubscribers: input.notifySubscribers ?? true,
      },
      headers: {
        'X-Upload-Content-Length': String(input.totalBytes),
        'X-Upload-Content-Type': input.mimeType,
      },
      body: {
        snippet: {
          title: mergedMetadata.title,
          description: mergedMetadata.description,
          tags: mergedMetadata.tags,
          categoryId: mergedMetadata.categoryId,
        },
        status: statusPayload,
      },
      workspaceId,
      channelId: resolvedChannelId,
      quotaCost: QuotaConstants.COST_VIDEO_UPLOAD,
    });

    const sessionUri = response.headers.get('location')?.trim();
    if (!sessionUri || !/^https?:\/\//i.test(sessionUri)) {
      throw new YouTubeApiError(
        'YouTube resumable upload initiation did not return a valid session Location URI',
        502,
      );
    }

    const resumableState: ResumableUploadState = {
      sessionUri,
      totalBytes: input.totalBytes,
      uploadedBytes: 0,
      chunkSizeBytes,
      mimeType: input.mimeType,
      status: 'INITIATED',
      initiatedAt: new Date(),
    };

    await this.videos.updateUploadSessionState(workspaceId, videoId, {
      status: VideoPipelineStatus.ASSET_PREPARATION,
      metadata: mergedMetadata,
      uploadProgressPercent: 0,
      resumableUpload: resumableState,
    });
    await this.cache.invalidateVideo(workspaceId, videoId);

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.UPDATE,
      targetType: AuditTarget.VIDEO,
      targetId: videoId,
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      newState: {
        channelId: resolvedChannelId,
        totalBytes: input.totalBytes,
        mimeType: input.mimeType,
        chunkSizeBytes,
      },
      metadata: { event: 'VIDEO_UPLOAD_INITIATED' },
    });

    logger.info(
      { workspaceId, channelId: resolvedChannelId, videoId, totalBytes: input.totalBytes },
      'Initiated YouTube resumable upload session',
    );

    return {
      videoId,
      channelId: resolvedChannelId,
      sessionActive: true,
      totalBytes: input.totalBytes,
      uploadedBytes: 0,
      chunkSizeBytes,
      progressPercent: 0,
      mimeType: input.mimeType,
    };
  }

  private async finalizeCompletedUpload(
    workspaceId: string,
    videoDoc: IVideoDocument,
    uploadPayload: RawYouTubeUploadCompleteResponse | undefined,
    auditContext?: WorkspaceAuditContext,
  ): Promise<UploadChunkResult> {
    const videoId = String(videoDoc._id);
    const youtubeVideoId = uploadPayload?.id;
    if (!youtubeVideoId) {
      throw new YouTubeApiError('YouTube completed upload without returning a video ID', 502);
    }

    const totalBytes = videoDoc.resumableUpload?.totalBytes ?? 1;
    const now = new Date();
    const isScheduled =
      videoDoc.metadata.privacyStatus === PrivacyStatus.PRIVATE &&
      videoDoc.metadata.scheduledPublishTime !== undefined &&
      videoDoc.metadata.scheduledPublishTime.getTime() > now.getTime();

    const completedSession: ResumableUploadState = {
      sessionUri: videoDoc.resumableUpload?.sessionUri,
      totalBytes,
      uploadedBytes: totalBytes,
      chunkSizeBytes: videoDoc.resumableUpload?.chunkSizeBytes ?? DEFAULT_UPLOAD_CHUNK_SIZE_BYTES,
      mimeType: videoDoc.resumableUpload?.mimeType ?? 'video/mp4',
      status: 'COMPLETED',
      initiatedAt: videoDoc.resumableUpload?.initiatedAt ?? now,
      completedAt: now,
    };

    const updated = await this.videos.updateUploadSessionState(workspaceId, videoId, {
      youtubeVideoId,
      etag: uploadPayload?.etag,
      publishedAt: uploadPayload?.snippet?.publishedAt
        ? new Date(uploadPayload.snippet.publishedAt)
        : now,
      lastSyncedAt: now,
      status: isScheduled ? VideoPipelineStatus.SCHEDULED : VideoPipelineStatus.PUBLISHED,
      uploadProgressPercent: 100,
      resumableUpload: completedSession,
    });

    const serialized = serializeVideo(updated ?? videoDoc);
    await this.cache.invalidateVideo(workspaceId, videoId, youtubeVideoId);
    await this.cache.setVideo(serialized);

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.PUBLISH,
      targetType: AuditTarget.VIDEO,
      targetId: videoId,
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      newState: {
        youtubeVideoId,
        totalBytes,
        status: completedSession.status,
      },
      metadata: { event: 'VIDEO_UPLOAD_COMPLETED' },
    });

    return {
      videoId,
      completed: true,
      uploadedBytes: totalBytes,
      totalBytes,
      progressPercent: 100,
      youtubeVideoId,
      video: serialized,
    };
  }

  public async uploadChunk(
    workspaceId: string,
    videoId: string,
    params: { chunk: Buffer; offset: number },
    auditContext?: WorkspaceAuditContext,
  ): Promise<UploadChunkResult> {
    const videoDoc = await this.videos.findByIdInWorkspace(workspaceId, videoId);
    if (!videoDoc) {
      throw new NotFoundError('Video not found in workspace');
    }

    const session = videoDoc.resumableUpload;
    if (!session?.sessionUri) {
      throw new BadRequestError('No active resumable upload session found for this video');
    }
    if (session.status === 'COMPLETED' || videoDoc.youtubeVideoId) {
      throw new ConflictError('Resumable upload has already completed for this video');
    }

    const { chunk, offset } = params;
    if (!Buffer.isBuffer(chunk) || chunk.length === 0) {
      throw new BadRequestError('Upload chunk payload cannot be empty');
    }
    if (offset < 0 || offset + chunk.length > session.totalBytes) {
      throw new BadRequestError(
        `Chunk byte range [${offset}, ${offset + chunk.length - 1}] exceeds totalBytes (${session.totalBytes})`,
      );
    }

    const isFinalChunk = offset + chunk.length === session.totalBytes;
    if (!isFinalChunk && chunk.length % YOUTUBE_CHUNK_ALIGNMENT_BYTES !== 0) {
      throw new BadRequestError(
        `Intermediate chunk length (${chunk.length}) must be a multiple of ${YOUTUBE_CHUNK_ALIGNMENT_BYTES} bytes (256 KiB)`,
      );
    }

    const rangeEnd = offset + chunk.length - 1;
    const response = await this.ytClient.request<RawYouTubeUploadCompleteResponse>({
      surface: 'upload',
      method: 'PUT',
      path: session.sessionUri,
      headers: {
        'Content-Length': String(chunk.length),
        'Content-Type': session.mimeType,
        'Content-Range': `bytes ${offset}-${rangeEnd}/${session.totalBytes}`,
      },
      rawBody: new Uint8Array(chunk),
      workspaceId,
      channelId: videoDoc.channelId,
      quotaCost: 0, // Quota is charged once on session initiation
      acceptedStatusCodes: [308],
    });

    if (response.status === 308) {
      const rangeLastByte = parseRangeLastByte(response.headers.get('range'));
      const uploadedBytes =
        rangeLastByte !== undefined ? rangeLastByte + 1 : offset + chunk.length;
      const progressPercent = Math.min(
        99,
        Math.floor((uploadedBytes / session.totalBytes) * 100),
      );

      await this.videos.updateUploadSessionState(workspaceId, videoId, {
        uploadProgressPercent: progressPercent,
        resumableUpload: {
          ...session,
          uploadedBytes,
          status: 'UPLOADING',
        },
      });
      await this.cache.invalidateVideo(workspaceId, videoId);

      return {
        videoId,
        completed: false,
        uploadedBytes,
        totalBytes: session.totalBytes,
        progressPercent,
      };
    }

    return this.finalizeCompletedUpload(workspaceId, videoDoc, response.data, auditContext);
  }

  public async probeUploadProgress(
    workspaceId: string,
    videoId: string,
    auditContext?: WorkspaceAuditContext,
  ): Promise<UploadStatusProbeResult> {
    const videoDoc = await this.videos.findByIdInWorkspace(workspaceId, videoId);
    if (!videoDoc) {
      throw new NotFoundError('Video not found in workspace');
    }

    const session = videoDoc.resumableUpload;
    if (!session) {
      return {
        videoId,
        sessionActive: false,
        status: 'NONE',
        uploadedBytes: 0,
        totalBytes: 0,
        chunkSizeBytes: DEFAULT_UPLOAD_CHUNK_SIZE_BYTES,
        progressPercent: videoDoc.uploadProgressPercent ?? 0,
        youtubeVideoId: videoDoc.youtubeVideoId,
      };
    }

    if (session.status === 'COMPLETED' || !session.sessionUri) {
      return {
        videoId,
        sessionActive: false,
        status: session.status,
        uploadedBytes: session.uploadedBytes,
        totalBytes: session.totalBytes,
        chunkSizeBytes: session.chunkSizeBytes,
        progressPercent: videoDoc.uploadProgressPercent,
        youtubeVideoId: videoDoc.youtubeVideoId,
      };
    }

    const probeResponse = await this.ytClient.request<RawYouTubeUploadCompleteResponse>({
      surface: 'upload',
      method: 'PUT',
      path: session.sessionUri,
      headers: {
        'Content-Length': '0',
        'Content-Range': `bytes */${session.totalBytes}`,
      },
      workspaceId,
      channelId: videoDoc.channelId,
      quotaCost: 0,
      acceptedStatusCodes: [308],
    });

    if (probeResponse.status === 200 || probeResponse.status === 201) {
      const finalized = await this.finalizeCompletedUpload(
        workspaceId,
        videoDoc,
        probeResponse.data,
        auditContext,
      );
      return {
        videoId,
        sessionActive: false,
        status: 'COMPLETED',
        uploadedBytes: finalized.totalBytes,
        totalBytes: finalized.totalBytes,
        chunkSizeBytes: session.chunkSizeBytes,
        progressPercent: 100,
        youtubeVideoId: finalized.youtubeVideoId,
      };
    }

    const rangeLastByte = parseRangeLastByte(probeResponse.headers.get('range'));
    const uploadedBytes = rangeLastByte !== undefined ? rangeLastByte + 1 : 0;
    const progressPercent = Math.min(
      99,
      Math.floor((uploadedBytes / session.totalBytes) * 100),
    );
    const nextStatus = uploadedBytes > 0 ? 'UPLOADING' : 'INITIATED';

    await this.videos.updateUploadSessionState(workspaceId, videoId, {
      uploadProgressPercent: progressPercent,
      resumableUpload: {
        ...session,
        uploadedBytes,
        status: nextStatus,
      },
    });

    return {
      videoId,
      sessionActive: true,
      status: nextStatus,
      uploadedBytes,
      totalBytes: session.totalBytes,
      chunkSizeBytes: session.chunkSizeBytes,
      progressPercent,
    };
  }

  /**
   * Streams an entire Buffer sequentially using resumable chunks, resuming automatically
   * from the last acknowledged YouTube byte offset if partially uploaded.
   */
  public async uploadBufferInChunks(
    workspaceId: string,
    videoId: string,
    fileBuffer: Buffer,
    options?: { chunkSizeBytes?: number },
    auditContext?: WorkspaceAuditContext,
  ): Promise<UploadChunkResult> {
    const probe = await this.probeUploadProgress(workspaceId, videoId, auditContext);
    if (probe.status === 'COMPLETED' && probe.youtubeVideoId) {
      return {
        videoId,
        completed: true,
        uploadedBytes: probe.totalBytes,
        totalBytes: probe.totalBytes,
        progressPercent: 100,
        youtubeVideoId: probe.youtubeVideoId,
      };
    }

    const chunkSize = normalizeChunkSizeBytes(options?.chunkSizeBytes ?? probe.chunkSizeBytes);
    let offset = probe.uploadedBytes;
    let lastResult: UploadChunkResult = {
      videoId,
      completed: false,
      uploadedBytes: offset,
      totalBytes: fileBuffer.length,
      progressPercent: probe.progressPercent,
    };

    while (offset < fileBuffer.length) {
      const end = Math.min(offset + chunkSize, fileBuffer.length);
      const slice = fileBuffer.subarray(offset, end);
      lastResult = await this.uploadChunk(
        workspaceId,
        videoId,
        { chunk: slice, offset },
        auditContext,
      );
      if (lastResult.completed) {
        return lastResult;
      }
      offset = lastResult.uploadedBytes;
    }

    return lastResult;
  }
}

export const videoUploadService = new VideoUploadService();
