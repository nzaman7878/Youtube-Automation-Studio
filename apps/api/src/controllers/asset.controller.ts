import { type NextFunction, type Request, type Response } from 'express';
import {
  type AttachAssetToVideoInput,
  type CreateMediaAssetInput,
  type ListMediaAssetsQueryInput,
} from '@yt-studio/shared';
import { BadRequestError, UnauthorizedError } from '../errors/app-error.js';
import { type AuthenticatedRequest } from '../middlewares/auth.middleware.js';
import { type ValidatedQueryRequest } from '../middlewares/validate.middleware.js';
import { assetService, type AssetService } from '../services/asset.service.js';
import { sendCreated, sendSuccess } from '../utils/response.js';

function getRequiredAssetId(req: Request): string {
  const raw = req.params['assetId'];
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new BadRequestError('Asset ID is required');
  }
  return raw.trim();
}

export class AssetController {
  private readonly service: AssetService;

  constructor(service: AssetService = assetService) {
    this.service = service;
  }

  public list = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const query =
        (req as ValidatedQueryRequest<ListMediaAssetsQueryInput>).validatedQuery ?? {
          page: 1,
          limit: 24,
        };
      const result = await this.service.listAssets(authReq.workspaceContext.workspaceId, query);
      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  };

  public create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const result = await this.service.createAsset(
        authReq.workspaceContext.workspaceId,
        req.body as CreateMediaAssetInput,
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

  public attach = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const body = req.body as AttachAssetToVideoInput;
      const result = await this.service.attachAssetToVideo(
        authReq.workspaceContext.workspaceId,
        getRequiredAssetId(req),
        body.videoId,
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

  public remove = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const result = await this.service.deleteAsset(
        authReq.workspaceContext.workspaceId,
        getRequiredAssetId(req),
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

export const assetController = new AssetController();
