import {
  AuditAction,
  AuditTarget,
  PrivacyStatus,
  QuotaConstants,
  VideoPipelineStatus,
  estimateScriptMetrics,
  type CreatePipelineVideoCardInput,
  type ListVideoCategoriesQueryInput,
  type PatchVideoMetadataInput,
  type SaveVideoScriptInput,
  type TransitionVideoStageInput,
  type VideoMetadata,
} from '@yt-studio/shared';
import { BadRequestError, NotFoundError } from '../errors/app-error.js';
import { logger } from '../logger/index.js';
import { type IVideoDocument, type VideoScriptState } from '../models/video.model.js';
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

interface RawYouTubeVideoUpdateResponse {
  id?: string;
  etag?: string;
  snippet?: {
    title?: string;
    description?: string;
    tags?: string[];
    categoryId?: string;
    defaultLanguage?: string;
    defaultAudioLanguage?: string;
  };
  status?: {
    privacyStatus?: string;
  };
}

interface RawYouTubeVideoCategoriesResponse {
  items?: Array<{
    id?: string;
    snippet?: {
      title?: string;
      assignable?: boolean;
      channelId?: string;
    };
  }>;
}

export interface VideoCategoryDto {
  id: string;
  title: string;
  assignable: boolean;
}

export interface UpdateVideoMetadataResult {
  video: Record<string, unknown>;
  syncedToYouTube: boolean;
  quotaUnitsCharged: number;
  changedFields: string[];
}

function normalizePrivacyStatus(raw: string | undefined, fallback: PrivacyStatus): PrivacyStatus {
  if (raw === PrivacyStatus.PUBLIC) return PrivacyStatus.PUBLIC;
  if (raw === PrivacyStatus.UNLISTED) return PrivacyStatus.UNLISTED;
  if (raw === PrivacyStatus.PRIVATE) return PrivacyStatus.PRIVATE;
  return fallback;
}

function serializeVideo(doc: IVideoDocument): Record<string, unknown> {
  return (typeof doc.toJSON === 'function' ? doc.toJSON() : doc) as Record<string, unknown>;
}

export class VideoMetadataService {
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

  public async updateMetadata(
    workspaceId: string,
    videoId: string,
    input: PatchVideoMetadataInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<UpdateVideoMetadataResult> {
    const existing = await this.videos.findByIdInWorkspace(workspaceId, videoId);
    if (!existing) {
      throw new NotFoundError('Video not found in workspace');
    }

    const sanitizedTags =
      input.tags !== undefined
        ? Array.from(new Set(input.tags.map((t) => t.trim()).filter(Boolean)))
        : existing.metadata.tags;

    if (sanitizedTags.join(',').length > 500) {
      throw new BadRequestError(
        'Total character count of video tags joined with commas must not exceed 500 characters',
      );
    }

    const changedFields: string[] = [];
    if (input.title !== undefined && input.title !== existing.metadata.title) {
      changedFields.push('title');
    }
    if (input.description !== undefined && input.description !== existing.metadata.description) {
      changedFields.push('description');
    }
    if (input.tags !== undefined) {
      changedFields.push('tags');
    }
    if (input.categoryId !== undefined && input.categoryId !== existing.metadata.categoryId) {
      changedFields.push('categoryId');
    }
    if (input.privacyStatus !== undefined && input.privacyStatus !== existing.metadata.privacyStatus) {
      changedFields.push('privacyStatus');
    }
    if (input.defaultLanguage !== undefined) {
      changedFields.push('defaultLanguage');
    }
    if (input.defaultAudioLanguage !== undefined) {
      changedFields.push('defaultAudioLanguage');
    }

    const mergedMetadata: VideoMetadata = {
      title: input.title ?? existing.metadata.title,
      description: input.description ?? existing.metadata.description,
      tags: sanitizedTags,
      categoryId: input.categoryId ?? existing.metadata.categoryId ?? '27',
      privacyStatus: input.privacyStatus ?? existing.metadata.privacyStatus,
      scheduledPublishTime: existing.metadata.scheduledPublishTime,
      playlistIds: existing.metadata.playlistIds ?? [],
    };

    const previousSnapshot = {
      title: existing.metadata.title,
      description: existing.metadata.description,
      tags: existing.metadata.tags,
      categoryId: existing.metadata.categoryId,
      privacyStatus: existing.metadata.privacyStatus,
    };

    let syncedToYouTube = false;
    let quotaUnitsCharged = 0;
    let nextEtag = existing.etag;
    let nextSyncedAt = existing.lastSyncedAt;

    // YouTube videos.update replaces the full snippet resource, so send merged fields together
    if (existing.youtubeVideoId && input.syncToYouTube !== false) {
      const includeStatusPart = input.privacyStatus !== undefined;
      const partParam = includeStatusPart ? 'snippet,status' : 'snippet';

      const snippetPayload: Record<string, unknown> = {
        title: mergedMetadata.title,
        description: mergedMetadata.description,
        tags: mergedMetadata.tags,
        categoryId: mergedMetadata.categoryId,
      };
      if (input.defaultLanguage) {
        snippetPayload['defaultLanguage'] = input.defaultLanguage;
      }
      if (input.defaultAudioLanguage) {
        snippetPayload['defaultAudioLanguage'] = input.defaultAudioLanguage;
      }

      const requestBody: Record<string, unknown> = {
        id: existing.youtubeVideoId,
        snippet: snippetPayload,
      };
      if (includeStatusPart) {
        requestBody['status'] = {
          privacyStatus: mergedMetadata.privacyStatus,
        };
      }

      const response = await this.ytClient.put<RawYouTubeVideoUpdateResponse>({
        surface: 'data',
        path: '/videos',
        query: { part: partParam },
        body: requestBody,
        workspaceId,
        channelId: existing.channelId,
        quotaCost: QuotaConstants.COST_MUTATION,
      });

      syncedToYouTube = true;
      quotaUnitsCharged = QuotaConstants.COST_MUTATION;
      nextEtag = response.data.etag ?? existing.etag;
      nextSyncedAt = new Date();

      if (response.data.snippet) {
        mergedMetadata.title = response.data.snippet.title?.trim() || mergedMetadata.title;
        mergedMetadata.description =
          response.data.snippet.description ?? mergedMetadata.description;
        if (Array.isArray(response.data.snippet.tags)) {
          mergedMetadata.tags = response.data.snippet.tags;
        }
        if (response.data.snippet.categoryId) {
          mergedMetadata.categoryId = response.data.snippet.categoryId;
        }
      }
      if (response.data.status?.privacyStatus) {
        mergedMetadata.privacyStatus = normalizePrivacyStatus(
          response.data.status.privacyStatus,
          mergedMetadata.privacyStatus,
        );
      }
    }

    const updated = await this.videos.updateUploadSessionState(workspaceId, videoId, {
      metadata: mergedMetadata,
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
      previousState: previousSnapshot,
      newState: {
        title: mergedMetadata.title,
        description: mergedMetadata.description,
        tags: mergedMetadata.tags,
        categoryId: mergedMetadata.categoryId,
        privacyStatus: mergedMetadata.privacyStatus,
      },
      metadata: {
        event: 'VIDEO_METADATA_UPDATED',
        syncedToYouTube,
        quotaUnitsCharged,
        changedFields,
      },
    });

    logger.info(
      {
        workspaceId,
        videoId,
        syncedToYouTube,
        quotaUnitsCharged,
        changedFields,
      },
      'Updated video metadata',
    );

    return {
      video: serialized,
      syncedToYouTube,
      quotaUnitsCharged,
      changedFields,
    };
  }

  public async listVideoCategories(
    workspaceId: string,
    query: ListVideoCategoriesQueryInput,
  ): Promise<VideoCategoryDto[]> {
    const channel = await this.channels.findByIdInWorkspace(workspaceId, query.channelId);
    if (!channel) {
      throw new NotFoundError('YouTube channel not found in workspace');
    }

    const response = await this.ytClient.get<RawYouTubeVideoCategoriesResponse>({
      surface: 'data',
      path: '/videoCategories',
      query: {
        part: 'snippet',
        regionCode: query.regionCode,
        hl: query.hl,
      },
      workspaceId,
      channelId: query.channelId,
      quotaCost: QuotaConstants.COST_READ_LIST,
    });

    const categories: VideoCategoryDto[] = [];
    for (const item of response.data.items ?? []) {
      if (!item.id || !item.snippet?.title) {
        continue;
      }
      if (item.snippet.assignable === false) {
        continue;
      }
      categories.push({
        id: item.id,
        title: item.snippet.title,
        assignable: item.snippet.assignable ?? true,
      });
    }

    return categories;
  }

  public async createPipelineDraft(
    workspaceId: string,
    input: CreatePipelineVideoCardInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<Record<string, unknown>> {
    const channel = await this.channels.findByIdInWorkspace(workspaceId, input.channelId);
    if (!channel) {
      throw new NotFoundError('YouTube channel not found in workspace');
    }

    if (input.status === VideoPipelineStatus.PUBLISHED) {
      throw new BadRequestError(
        'Cannot create a video directly in PUBLISHED status without YouTube upload and publish',
      );
    }

    const created = await this.videos.createDraftVideo({
      workspaceId,
      channelId: input.channelId,
      status: input.status ?? VideoPipelineStatus.IDEA,
      metadata: {
        title: input.title,
        description: input.description ?? '',
        tags: input.tags ?? [],
        categoryId: '27',
        privacyStatus: input.privacyStatus ?? PrivacyStatus.PRIVATE,
        playlistIds: [],
      },
    });

    const serialized = serializeVideo(created);
    await this.cache.setVideo(serialized);

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.CREATE,
      targetType: AuditTarget.VIDEO,
      targetId: String(created._id),
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      newState: {
        channelId: input.channelId,
        title: created.metadata.title,
        status: created.status,
      },
      metadata: { event: 'VIDEO_PIPELINE_CARD_CREATED' },
    });

    return serialized;
  }

  public async transitionPipelineStage(
    workspaceId: string,
    videoId: string,
    input: TransitionVideoStageInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<{
    video: Record<string, unknown>;
    previousStatus: VideoPipelineStatus;
    currentStatus: VideoPipelineStatus;
  }> {
    const existing = await this.videos.findByIdInWorkspace(workspaceId, videoId);
    if (!existing) {
      throw new NotFoundError('Video not found in workspace');
    }

    if (
      input.status === VideoPipelineStatus.PUBLISHED &&
      !existing.youtubeVideoId
    ) {
      throw new BadRequestError(
        'Cannot move an un-uploaded draft directly to PUBLISHED status',
      );
    }

    const previousStatus = existing.status;
    const updated = await this.videos.updateUploadSessionState(workspaceId, videoId, {
      status: input.status,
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
      previousState: { status: previousStatus },
      newState: { status: input.status },
      metadata: {
        event: 'VIDEO_PIPELINE_STAGE_CHANGED',
        ...(input.note ? { note: input.note } : {}),
      },
    });

    return {
      video: serialized,
      previousStatus,
      currentStatus: input.status,
    };
  }

  public async getVideoScript(
    workspaceId: string,
    videoId: string,
  ): Promise<{
    videoId: string;
    channelId: string;
    title: string;
    status: VideoPipelineStatus;
    script: VideoScriptState | null;
  }> {
    const existing = await this.videos.findByIdInWorkspace(workspaceId, videoId);
    if (!existing) {
      throw new NotFoundError('Video not found in workspace');
    }

    return {
      videoId: String(existing._id),
      channelId: existing.channelId,
      title: existing.metadata.title,
      status: existing.status,
      script: existing.script ?? null,
    };
  }

  public async saveVideoScript(
    workspaceId: string,
    videoId: string,
    input: SaveVideoScriptInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<{ video: Record<string, unknown>; script: VideoScriptState }> {
    const existing = await this.videos.findByIdInWorkspace(workspaceId, videoId);
    if (!existing) {
      throw new NotFoundError('Video not found in workspace');
    }

    const metrics = estimateScriptMetrics({
      openingHook: input.openingHook,
      sections: input.sections,
      closingCta: input.closingCta,
    });

    const scriptState: VideoScriptState = {
      openingHook: input.openingHook,
      ...(input.hookVisualDirection
        ? { hookVisualDirection: input.hookVisualDirection }
        : {}),
      sections: input.sections,
      closingCta: input.closingCta,
      ctaType: input.ctaType ?? 'NEXT_VIDEO',
      bRollNotes: input.bRollNotes ?? [],
      ...(input.pacingNotes ? { pacingNotes: input.pacingNotes } : {}),
      wordCount: metrics.wordCount,
      estimatedDurationSeconds: metrics.estimatedDurationSeconds,
      ...(input.sourceAgentRunId
        ? { sourceAgentRunId: input.sourceAgentRunId }
        : {}),
      updatedAt: new Date(),
    };

    const shouldAdvance =
      input.advanceToScripting &&
      (existing.status === VideoPipelineStatus.IDEA ||
        existing.status === VideoPipelineStatus.RESEARCH);

    const updated = await this.videos.updateUploadSessionState(workspaceId, videoId, {
      script: scriptState,
      ...(shouldAdvance ? { status: VideoPipelineStatus.SCRIPTING } : {}),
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
      newState: {
        wordCount: scriptState.wordCount,
        estimatedDurationSeconds: scriptState.estimatedDurationSeconds,
        sectionCount: scriptState.sections.length,
        status: shouldAdvance ? VideoPipelineStatus.SCRIPTING : existing.status,
      },
      metadata: {
        event: 'VIDEO_SCRIPT_SAVED',
        ...(input.sourceAgentRunId ? { sourceAgentRunId: input.sourceAgentRunId } : {}),
      },
    });

    return {
      video: serialized,
      script: scriptState,
    };
  }
}

export const videoMetadataService = new VideoMetadataService();
