import { type NextFunction, type Request, type Response } from 'express';
import {
  type AddPlaylistItemRequestInput,
  type CreatePlaylistRequestInput,
  type ListPlaylistsQueryInput,
  type ReorderPlaylistItemRequestInput,
  type SyncPlaylistsRequestInput,
  type UpdatePlaylistRequestInput,
} from '@yt-studio/shared';
import { BadRequestError, UnauthorizedError } from '../errors/app-error.js';
import { type AuthenticatedRequest } from '../middlewares/auth.middleware.js';
import { type ValidatedQueryRequest } from '../middlewares/validate.middleware.js';
import { playlistService, type PlaylistService } from '../services/playlist.service.js';
import { sendCreated, sendSuccess } from '../utils/response.js';

function getRequiredParam(req: Request, key: string, label: string): string {
  const raw = req.params[key];
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new BadRequestError(`${label} is required`);
  }
  return raw.trim();
}

export class PlaylistController {
  private readonly service: PlaylistService;

  constructor(service: PlaylistService = playlistService) {
    this.service = service;
  }

  private getAuditContext(authReq: AuthenticatedRequest, req: Request) {
    return {
      actorUserId: authReq.authUser?.id,
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
    };
  }

  public sync = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const result = await this.service.syncChannelPlaylists(
        authReq.workspaceContext.workspaceId,
        req.body as SyncPlaylistsRequestInput,
        this.getAuditContext(authReq, req),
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
        (req as ValidatedQueryRequest<ListPlaylistsQueryInput>).validatedQuery ?? {
          page: 1,
          limit: 20,
        };

      const result = await this.service.listPlaylists(
        authReq.workspaceContext.workspaceId,
        query,
      );
      sendSuccess(res, result.playlists, 200, { pagination: result.pagination });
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

      const playlist = await this.service.getPlaylist(
        authReq.workspaceContext.workspaceId,
        getRequiredParam(req, 'playlistId', 'Playlist ID'),
      );
      sendSuccess(res, { playlist });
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

      const playlist = await this.service.createPlaylist(
        authReq.workspaceContext.workspaceId,
        req.body as CreatePlaylistRequestInput,
        this.getAuditContext(authReq, req),
      );
      sendCreated(res, { playlist });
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

      const playlist = await this.service.updatePlaylist(
        authReq.workspaceContext.workspaceId,
        getRequiredParam(req, 'playlistId', 'Playlist ID'),
        req.body as UpdatePlaylistRequestInput,
        this.getAuditContext(authReq, req),
      );
      sendSuccess(res, { playlist });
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

      const result = await this.service.deletePlaylist(
        authReq.workspaceContext.workspaceId,
        getRequiredParam(req, 'playlistId', 'Playlist ID'),
        this.getAuditContext(authReq, req),
      );
      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  };

  public addItem = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const playlist = await this.service.addItemToPlaylist(
        authReq.workspaceContext.workspaceId,
        getRequiredParam(req, 'playlistId', 'Playlist ID'),
        req.body as AddPlaylistItemRequestInput,
        this.getAuditContext(authReq, req),
      );
      sendCreated(res, { playlist });
    } catch (err) {
      next(err);
    }
  };

  public reorderItem = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const playlist = await this.service.reorderPlaylistItem(
        authReq.workspaceContext.workspaceId,
        getRequiredParam(req, 'playlistId', 'Playlist ID'),
        getRequiredParam(req, 'itemId', 'Playlist item ID'),
        req.body as ReorderPlaylistItemRequestInput,
        this.getAuditContext(authReq, req),
      );
      sendSuccess(res, { playlist });
    } catch (err) {
      next(err);
    }
  };

  public removeItem = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const playlist = await this.service.removePlaylistItem(
        authReq.workspaceContext.workspaceId,
        getRequiredParam(req, 'playlistId', 'Playlist ID'),
        getRequiredParam(req, 'itemId', 'Playlist item ID'),
        this.getAuditContext(authReq, req),
      );
      sendSuccess(res, { playlist });
    } catch (err) {
      next(err);
    }
  };
}

export const playlistController = new PlaylistController();
