import { type NextFunction, type Request, type Response } from 'express';
import {
  type GetVideoQueryInput,
  type ListVideosQueryInput,
  type SyncVideosRequestInput,
} from '@yt-studio/shared';
import { BadRequestError, UnauthorizedError } from '../errors/app-error.js';
import { type AuthenticatedRequest } from '../middlewares/auth.middleware.js';
import { type ValidatedQueryRequest } from '../middlewares/validate.middleware.js';
import { videoSyncService, type VideoSyncService } from '../services/video-sync.service.js';
import { sendSuccess } from '../utils/response.js';

function getRequiredVideoId(req: Request): string {
  const raw = req.params['videoId'];
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new BadRequestError('Video ID is required');
  }
  return raw.trim();
}

export class VideoController {
  private readonly syncService: VideoSyncService;

  constructor(syncService: VideoSyncService = videoSyncService) {
    this.syncService = syncService;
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
}

export const videoController = new VideoController();
