import crypto from 'node:crypto';
import {
  AuditAction,
  AuditTarget,
  MediaAssetKindEnum,
  validateAssetConstraints,
  type CreateMediaAssetInput,
  type ListMediaAssetsQueryInput,
  type MediaAssetKind,
} from '@yt-studio/shared';
import { BadRequestError, NotFoundError } from '../errors/app-error.js';
import { type IMediaAssetDocument } from '../models/media-asset.model.js';
import { type IVideoDocument } from '../models/video.model.js';
import {
  channelRepository,
  type IChannelRepository,
} from '../repositories/channel.repository.js';
import {
  mediaAssetRepository,
  type IMediaAssetRepository,
} from '../repositories/media-asset.repository.js';
import {
  videoRepository,
  type IVideoRepository,
} from '../repositories/video.repository.js';
import { auditService, type IAuditService } from './audit.service.js';
import { videoCacheService, type VideoCacheService } from './video-cache.service.js';
import { type WorkspaceAuditContext } from './workspace.service.js';

export interface AssetStorageKindSummary {
  count: number;
  bytes: number;
}

export interface AssetStorageSummary {
  totalFiles: number;
  totalBytes: number;
  byKind: Record<MediaAssetKind, AssetStorageKindSummary>;
}

export interface ListAssetsResult {
  assets: Record<string, unknown>[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  summary: AssetStorageSummary;
}

export interface CreateAssetResult {
  asset: Record<string, unknown>;
  attachedVideo?: Record<string, unknown>;
}

export interface AttachAssetResult {
  asset: Record<string, unknown>;
  video: Record<string, unknown>;
}

export interface DeleteAssetResult {
  deleted: true;
  assetId: string;
}

function serializeDocument<T extends { toJSON?: () => unknown }>(doc: T): Record<string, unknown> {
  return (typeof doc.toJSON === 'function' ? doc.toJSON() : doc) as Record<string, unknown>;
}

function sanitizeFilename(filename: string): string {
  const normalized = filename
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return normalized.length > 0 ? normalized : 'asset';
}

function buildEmptyKindSummary(): Record<MediaAssetKind, AssetStorageKindSummary> {
  const byKind = {} as Record<MediaAssetKind, AssetStorageKindSummary>;
  for (const kind of MediaAssetKindEnum.options) {
    byKind[kind] = { count: 0, bytes: 0 };
  }
  return byKind;
}

function buildVideoAssetsPatch(asset: IMediaAssetDocument): IVideoDocument['assets'] {
  if (asset.kind === 'THUMBNAIL') {
    return {
      thumbnailStorageKey: asset.storageKey,
      ...(asset.publicUrl ? { thumbnailUrl: asset.publicUrl } : {}),
    };
  }

  if (asset.kind === 'VIDEO_FILE') {
    return {
      videoStorageKey: asset.storageKey,
      ...(asset.durationSeconds !== undefined ? { durationSeconds: asset.durationSeconds } : {}),
      ...(asset.width && asset.height ? { resolution: `${asset.width}x${asset.height}` } : {}),
    };
  }

  if (asset.kind === 'CAPTIONS_SRT') {
    return {
      srtStorageKey: asset.storageKey,
    };
  }

  return {};
}

export class AssetService {
  private readonly assets: IMediaAssetRepository;
  private readonly channels: IChannelRepository;
  private readonly videos: IVideoRepository;
  private readonly cache: VideoCacheService;
  private readonly audit: IAuditService;

  constructor(deps?: {
    assetRepo?: IMediaAssetRepository;
    channelRepo?: IChannelRepository;
    videoRepo?: IVideoRepository;
    videoCache?: VideoCacheService;
    audit?: IAuditService;
  }) {
    this.assets = deps?.assetRepo ?? mediaAssetRepository;
    this.channels = deps?.channelRepo ?? channelRepository;
    this.videos = deps?.videoRepo ?? videoRepository;
    this.cache = deps?.videoCache ?? videoCacheService;
    this.audit = deps?.audit ?? auditService;
  }

  private async syncAssetToVideo(
    workspaceId: string,
    asset: IMediaAssetDocument,
    video: IVideoDocument,
  ): Promise<IVideoDocument> {
    const videoId = String(video._id);
    const assetsPatch = buildVideoAssetsPatch(asset);

    if (Object.keys(assetsPatch).length === 0) {
      return video;
    }

    const updated =
      (await this.videos.updateUploadSessionState(workspaceId, videoId, {
        assets: assetsPatch,
      })) ?? video;

    await this.cache.invalidateVideo(workspaceId, videoId, updated.youtubeVideoId);
    await this.cache.setVideo(serializeDocument(updated));

    return updated;
  }

  public async createAsset(
    workspaceId: string,
    input: CreateMediaAssetInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<CreateAssetResult> {
    const check = validateAssetConstraints({
      kind: input.kind,
      mimeType: input.mimeType,
      sizeBytes: input.sizeBytes,
    });

    if (!check.valid) {
      throw new BadRequestError(check.reason ?? 'Asset violates validation constraints');
    }

    if (input.channelId) {
      const channel = await this.channels.findByIdInWorkspace(workspaceId, input.channelId);
      if (!channel) {
        throw new NotFoundError('Channel not found in workspace');
      }
    }

    let targetVideo: IVideoDocument | null = null;
    if (input.videoId) {
      targetVideo = await this.videos.findByIdInWorkspace(workspaceId, input.videoId);
      if (!targetVideo) {
        throw new NotFoundError('Video not found in workspace');
      }
    }

    const resolvedChannelId = input.channelId ?? targetVideo?.channelId;
    const storageKey =
      input.storageKey?.trim() ||
      `ws/${workspaceId}/assets/${crypto.randomUUID()}-${sanitizeFilename(input.filename)}`;
    const tags = Array.from(new Set((input.tags ?? []).map((t) => t.trim()).filter(Boolean)));

    const created = await this.assets.createAsset({
      workspaceId,
      ...(resolvedChannelId ? { channelId: resolvedChannelId } : {}),
      ...(input.videoId ? { videoId: input.videoId } : {}),
      kind: input.kind,
      filename: input.filename.trim(),
      mimeType: input.mimeType.trim().toLowerCase(),
      sizeBytes: input.sizeBytes,
      storageKey,
      ...(input.publicUrl ? { publicUrl: input.publicUrl } : {}),
      ...(input.width !== undefined ? { width: input.width } : {}),
      ...(input.height !== undefined ? { height: input.height } : {}),
      ...(input.durationSeconds !== undefined ? { durationSeconds: input.durationSeconds } : {}),
      tags,
      ...(auditContext?.actorUserId ? { createdByUserId: auditContext.actorUserId } : {}),
    });

    const assetId = String(created._id);
    let attachedVideo: Record<string, unknown> | undefined;

    if (targetVideo) {
      const updatedVideo = await this.syncAssetToVideo(workspaceId, created, targetVideo);
      attachedVideo = serializeDocument(updatedVideo);
    }

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.CREATE,
      targetType: AuditTarget.VIDEO,
      targetId: assetId,
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      newState: {
        kind: created.kind,
        filename: created.filename,
        mimeType: created.mimeType,
        sizeBytes: created.sizeBytes,
        storageKey: created.storageKey,
        ...(created.videoId ? { videoId: created.videoId } : {}),
      },
      metadata: {
        event: 'MEDIA_ASSET_CREATED',
        kind: created.kind,
        filename: created.filename,
      },
    });

    return {
      asset: serializeDocument(created),
      ...(attachedVideo ? { attachedVideo } : {}),
    };
  }

  public async listAssets(
    workspaceId: string,
    query: ListMediaAssetsQueryInput,
  ): Promise<ListAssetsResult> {
    const [pageResult, summarySource] = await Promise.all([
      this.assets.listByWorkspace(workspaceId, query),
      this.assets.listByWorkspace(workspaceId, {
        ...(query.channelId ? { channelId: query.channelId } : {}),
        ...(query.videoId ? { videoId: query.videoId } : {}),
        page: 1,
        limit: 100,
      }),
    ]);

    const byKind = buildEmptyKindSummary();
    let totalBytes = 0;

    for (const item of summarySource.data) {
      const bytes = typeof item.sizeBytes === 'number' ? item.sizeBytes : 0;
      totalBytes += bytes;
      const bucket = byKind[item.kind];
      if (bucket) {
        bucket.count += 1;
        bucket.bytes += bytes;
      }
    }

    return {
      assets: pageResult.data.map((doc) => serializeDocument(doc)),
      total: pageResult.total,
      page: pageResult.page,
      limit: pageResult.limit,
      totalPages: pageResult.totalPages,
      summary: {
        totalFiles: summarySource.total,
        totalBytes,
        byKind,
      },
    };
  }

  public async attachAssetToVideo(
    workspaceId: string,
    assetId: string,
    videoId: string,
    auditContext?: WorkspaceAuditContext,
  ): Promise<AttachAssetResult> {
    const existingAsset = await this.assets.findByIdInWorkspace(workspaceId, assetId);
    if (!existingAsset) {
      throw new NotFoundError('Asset not found in workspace');
    }

    const existingVideo = await this.videos.findByIdInWorkspace(workspaceId, videoId);
    if (!existingVideo) {
      throw new NotFoundError('Video not found in workspace');
    }

    const updatedAsset =
      (await this.assets.updateVideoAttachment(workspaceId, assetId, videoId)) ?? existingAsset;

    const updatedVideo = await this.syncAssetToVideo(workspaceId, updatedAsset, existingVideo);

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.UPDATE,
      targetType: AuditTarget.VIDEO,
      targetId: videoId,
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      newState: {
        assetId,
        kind: updatedAsset.kind,
        storageKey: updatedAsset.storageKey,
      },
      metadata: {
        event: 'MEDIA_ASSET_ATTACHED',
        assetId,
        kind: updatedAsset.kind,
      },
    });

    return {
      asset: serializeDocument(updatedAsset),
      video: serializeDocument(updatedVideo),
    };
  }

  public async deleteAsset(
    workspaceId: string,
    assetId: string,
    auditContext?: WorkspaceAuditContext,
  ): Promise<DeleteAssetResult> {
    const deleted = await this.assets.softDeleteInWorkspace(workspaceId, assetId);
    if (!deleted) {
      throw new NotFoundError('Asset not found in workspace');
    }

    const resolvedId = String(deleted._id ?? assetId);

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.DELETE,
      targetType: AuditTarget.VIDEO,
      targetId: resolvedId,
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      metadata: {
        event: 'MEDIA_ASSET_DELETED',
        kind: deleted.kind,
        filename: deleted.filename,
      },
    });

    return {
      deleted: true,
      assetId: resolvedId,
    };
  }
}

export const assetService = new AssetService();
