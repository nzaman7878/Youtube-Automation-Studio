import { type NextFunction, type Request, type Response } from 'express';
import {
  type CreatePipelineVideoCardInput,
  type DispatchDueSchedulesInput,
  type GetVideoQueryInput,
  type InitiateResumableUploadInput,
  type ListScheduledVideosQueryInput,
  type ListVideoCategoriesQueryInput,
  type ListVideosQueryInput,
  type PatchVideoMetadataInput,
  type PublishVideoNowInput,
  type SaveVideoScriptInput,
  type ScheduleVideoPublishInput,
  type SyncVideosRequestInput,
  type TransitionVideoStageInput,
  type UploadChunkQueryInput,
  UploadThumbnailJsonSchema,
} from '@yt-studio/shared';
import { BadRequestError, UnauthorizedError } from '../errors/app-error.js';
import { type AuthenticatedRequest } from '../middlewares/auth.middleware.js';
import { type ValidatedQueryRequest } from '../middlewares/validate.middleware.js';
import { videoSyncService, type VideoSyncService } from '../services/video-sync.service.js';
import {
  parseContentRangeHeader,
  videoUploadService,
  type VideoUploadService,
} from '../services/video-upload.service.js';
import {
  videoMetadataService,
  type VideoMetadataService,
} from '../services/video-metadata.service.js';
import {
  videoThumbnailService,
  type VideoThumbnailService,
} from '../services/video-thumbnail.service.js';
import {
  videoPublishService,
  type VideoPublishService,
} from '../services/video-publish.service.js';
import { sendCreated, sendSuccess } from '../utils/response.js';

function getRequiredVideoId(req: Request): string {
  const raw = req.params['videoId'];
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new BadRequestError('Video ID is required');
  }
  return raw.trim();
}

export class VideoController {
  private readonly syncService: VideoSyncService;
  private readonly uploadService: VideoUploadService;
  private readonly metadataService: VideoMetadataService;
  private readonly thumbnailService: VideoThumbnailService;
  private readonly publishService: VideoPublishService;

  constructor(
    syncService: VideoSyncService = videoSyncService,
    uploadService: VideoUploadService = videoUploadService,
    metadataService: VideoMetadataService = videoMetadataService,
    thumbnailService: VideoThumbnailService = videoThumbnailService,
    publishService: VideoPublishService = videoPublishService,
  ) {
    this.syncService = syncService;
    this.uploadService = uploadService;
    this.metadataService = metadataService;
    this.thumbnailService = thumbnailService;
    this.publishService = publishService;
  }

  public sync = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const result = await this.syncService.syncChannelVideos(
        authReq.workspaceContext.workspaceId,
        req.body as SyncVideosRequestInput,
        {
          actorUserId: authReq.authUser?.id,
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      );
      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  };

  public list = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const query =
        (req as ValidatedQueryRequest<ListVideosQueryInput>).validatedQuery ?? {
          page: 1,
          limit: 20,
        };

      const result = await this.syncService.listVideos(
        authReq.workspaceContext.workspaceId,
        query,
      );
      sendSuccess(res, result.videos, 200, { pagination: result.pagination });
    } catch (err) {
      next(err);
    }
  };

  public getOne = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const query = (req as ValidatedQueryRequest<GetVideoQueryInput>).validatedQuery;
      const result = await this.syncService.getVideo(
        authReq.workspaceContext.workspaceId,
        getRequiredVideoId(req),
        { refresh: query?.refresh === true },
        {
          actorUserId: authReq.authUser?.id,
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      );

      sendSuccess(res, {
        video: result.video,
        cacheHit: result.cacheHit,
        refreshedFromYouTube: result.refreshedFromYouTube,
      });
    } catch (err) {
      next(err);
    }
  };

  public initiateUpload = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const result = await this.uploadService.initiateResumableUpload(
        authReq.workspaceContext.workspaceId,
        req.body as InitiateResumableUploadInput,
        {
          actorUserId: authReq.authUser?.id,
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      );
      sendCreated(res, result);
    } catch (err) {
      next(err);
    }
  };

  public uploadChunk = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const videoId = getRequiredVideoId(req);
      const query = (req as ValidatedQueryRequest<UploadChunkQueryInput>).validatedQuery;
      const contentRange = parseContentRangeHeader(req.get('content-range'));

      let chunk: Buffer | undefined;
      let offset = contentRange?.start ?? query?.offset ?? 0;

      if (Buffer.isBuffer(req.body)) {
        chunk = req.body;
      } else if (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) {
        const bodyRecord = req.body as Record<string, unknown>;
        const dataBase64 = bodyRecord['dataBase64'];
        if (typeof dataBase64 === 'string' && dataBase64.length > 0) {
          chunk = Buffer.from(dataBase64, 'base64');
          if (typeof bodyRecord['offset'] === 'number' && contentRange === undefined) {
            offset = bodyRecord['offset'];
          }
        }
      }

      if (!chunk || chunk.length === 0) {
        throw new BadRequestError('Upload chunk body (binary stream or base64 payload) is required');
      }

      const result = await this.uploadService.uploadChunk(
        authReq.workspaceContext.workspaceId,
        videoId,
        { chunk, offset },
        {
          actorUserId: authReq.authUser?.id,
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      );

      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  };

  public getUploadStatus = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const result = await this.uploadService.probeUploadProgress(
        authReq.workspaceContext.workspaceId,
        getRequiredVideoId(req),
        {
          actorUserId: authReq.authUser?.id,
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      );

      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  };

  public updateMetadata = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const result = await this.metadataService.updateMetadata(
        authReq.workspaceContext.workspaceId,
        getRequiredVideoId(req),
        req.body as PatchVideoMetadataInput,
        {
          actorUserId: authReq.authUser?.id,
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      );

      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  };

  public listCategories = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const query = (req as ValidatedQueryRequest<ListVideoCategoriesQueryInput>).validatedQuery;
      if (!query) {
        throw new BadRequestError('channelId query parameter is required');
      }

      const categories = await this.metadataService.listVideoCategories(
        authReq.workspaceContext.workspaceId,
        query,
      );

      sendSuccess(res, { categories });
    } catch (err) {
      next(err);
    }
  };

  public uploadThumbnail = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const videoId = getRequiredVideoId(req);
      let imageBuffer: Buffer;
      let declaredMimeType: string | undefined;
      let thumbnailStorageKey: string | undefined;
      let syncToYouTube = true;

      if (Buffer.isBuffer(req.body)) {
        imageBuffer = req.body;
        const contentType = req.get('content-type')?.split(';')[0]?.trim().toLowerCase();
        if (contentType && contentType !== 'application/octet-stream') {
          declaredMimeType = contentType;
        }
        const storageKeyHeader = req.get('x-thumbnail-storage-key')?.trim();
        if (storageKeyHeader) {
          thumbnailStorageKey = storageKeyHeader;
        }
        const syncQuery = req.query['syncToYouTube'];
        if (syncQuery === 'false') {
          syncToYouTube = false;
        }
      } else {
        const parsed = UploadThumbnailJsonSchema.parse(req.body);
        imageBuffer = Buffer.from(parsed.dataBase64, 'base64');
        declaredMimeType = parsed.mimeType;
        thumbnailStorageKey = parsed.thumbnailStorageKey;
        syncToYouTube = parsed.syncToYouTube;
      }

      const result = await this.thumbnailService.uploadThumbnail(
        authReq.workspaceContext.workspaceId,
        videoId,
        {
          imageBuffer,
          declaredMimeType,
          thumbnailStorageKey,
          syncToYouTube,
        },
        {
          actorUserId: authReq.authUser?.id,
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      );

      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  };

  public schedulePublish = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const result = await this.publishService.schedulePublish(
        authReq.workspaceContext.workspaceId,
        getRequiredVideoId(req),
        req.body as ScheduleVideoPublishInput,
        {
          actorUserId: authReq.authUser?.id,
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      );

      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  };

  public publishNow = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const result = await this.publishService.publishNow(
        authReq.workspaceContext.workspaceId,
        getRequiredVideoId(req),
        req.body as PublishVideoNowInput,
        {
          actorUserId: authReq.authUser?.id,
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      );

      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  };

  public cancelSchedule = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const result = await this.publishService.cancelSchedule(
        authReq.workspaceContext.workspaceId,
        getRequiredVideoId(req),
        {
          actorUserId: authReq.authUser?.id,
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      );

      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  };

  public listScheduled = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const query =
        (req as ValidatedQueryRequest<ListScheduledVideosQueryInput>).validatedQuery ?? {
          page: 1,
          limit: 20,
        };

      const result = await this.publishService.listScheduled(
        authReq.workspaceContext.workspaceId,
        query,
      );

      sendSuccess(res, result.videos, 200, { pagination: result.pagination });
    } catch (err) {
      next(err);
    }
  };

  public dispatchDueSchedules = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const result = await this.publishService.dispatchDueSchedules(
        authReq.workspaceContext.workspaceId,
        (req.body ?? {}) as DispatchDueSchedulesInput,
        {
          actorUserId: authReq.authUser?.id,
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      );

      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  };

  public createDraft = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const video = await this.metadataService.createPipelineDraft(
        authReq.workspaceContext.workspaceId,
        req.body as CreatePipelineVideoCardInput,
        {
          actorUserId: authReq.authUser?.id,
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      );

      sendCreated(res, { video });
    } catch (err) {
      next(err);
    }
  };

  public transitionStage = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const result = await this.metadataService.transitionPipelineStage(
        authReq.workspaceContext.workspaceId,
        getRequiredVideoId(req),
        req.body as TransitionVideoStageInput,
        {
          actorUserId: authReq.authUser?.id,
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      );

      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  };

  public getScript = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const result = await this.metadataService.getVideoScript(
        authReq.workspaceContext.workspaceId,
        getRequiredVideoId(req),
      );
      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  };

  public saveScript = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const result = await this.metadataService.saveVideoScript(
        authReq.workspaceContext.workspaceId,
        getRequiredVideoId(req),
        req.body as SaveVideoScriptInput,
        {
          actorUserId: authReq.authUser?.id,
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      );
      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  };
}

export const videoController = new VideoController();
