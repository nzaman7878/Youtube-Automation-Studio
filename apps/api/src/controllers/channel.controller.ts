import { type NextFunction, type Request, type Response } from 'express';
import {
  type ListUploadsPlaylistQuery,
  type ListWorkspaceChannelsQuery,
  type SyncChannelInput,
  type UpdateChannelSettingsInput,
} from '@yt-studio/shared';
import { BadRequestError, UnauthorizedError } from '../errors/app-error.js';
import { type AuthenticatedRequest } from '../middlewares/auth.middleware.js';
import { type ValidatedQueryRequest } from '../middlewares/validate.middleware.js';
import { channelService, type ChannelService } from '../services/channel.service.js';
import {
  channelSyncService,
  type ChannelSyncService,
} from '../services/channel-sync.service.js';
import { sendSuccess } from '../utils/response.js';

function getRequiredChannelId(req: Request): string {
  const raw = req.params['channelId'];
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new BadRequestError('Channel ID is required');
  }
  return raw.trim();
}

export class ChannelController {
  private readonly service: ChannelService;
  private readonly syncService: ChannelSyncService;

  constructor(
    service: ChannelService = channelService,
    syncService: ChannelSyncService = channelSyncService,
  ) {
    this.service = service;
    this.syncService = syncService;
  }

  public list = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const query = (req as ValidatedQueryRequest<ListWorkspaceChannelsQuery>).validatedQuery;
      const includeInactive = query?.includeInactive ?? true;

      const result = await this.service.listChannels(
        authReq.workspaceContext.workspaceId,
        includeInactive,
      );
      sendSuccess(res, result);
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

      const channel = await this.service.getChannel(
        authReq.workspaceContext.workspaceId,
        getRequiredChannelId(req),
      );
      sendSuccess(res, { channel });
    } catch (err) {
      next(err);
    }
  };

  public update = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const channel = await this.service.updateChannel(
        authReq.workspaceContext.workspaceId,
        getRequiredChannelId(req),
        req.body as UpdateChannelSettingsInput,
        {
          actorUserId: authReq.authUser?.id,
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      );
      sendSuccess(res, { channel });
    } catch (err) {
      next(err);
    }
  };

  public setDefault = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const channel = await this.service.setDefaultChannel(
        authReq.workspaceContext.workspaceId,
        getRequiredChannelId(req),
        {
          actorUserId: authReq.authUser?.id,
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      );
      sendSuccess(res, { channel });
    } catch (err) {
      next(err);
    }
  };

  public refreshToken = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const result = await this.service.refreshChannelToken(
        authReq.workspaceContext.workspaceId,
        getRequiredChannelId(req),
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

  public syncChannel = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const result = await this.syncService.syncChannel(
        authReq.workspaceContext.workspaceId,
        getRequiredChannelId(req),
        (req.body ?? {}) as SyncChannelInput,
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

  public syncAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const result = await this.syncService.syncAllWorkspaceChannels(
        authReq.workspaceContext.workspaceId,
        (req.body ?? {}) as SyncChannelInput,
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

  public listUploads = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const query = (req as ValidatedQueryRequest<ListUploadsPlaylistQuery>).validatedQuery;
      const result = await this.syncService.listUploadsPlaylist(
        authReq.workspaceContext.workspaceId,
        getRequiredChannelId(req),
        query,
      );
      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  };

  public disconnect = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const result = await this.service.disconnectChannel(
        authReq.workspaceContext.workspaceId,
        getRequiredChannelId(req),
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

export const channelController = new ChannelController();
