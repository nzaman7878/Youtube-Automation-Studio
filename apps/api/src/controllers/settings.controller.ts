import { type NextFunction, type Request, type Response } from 'express';
import {
  ExternalProviderKeyEnum,
  type CreateApiKeyInput,
  type UpdateWorkspaceSettingsInput,
  type UpsertProviderSecretInput,
} from '@yt-studio/shared';
import { BadRequestError, UnauthorizedError } from '../errors/app-error.js';
import { type AuthenticatedRequest } from '../middlewares/auth.middleware.js';
import {
  settingsService,
  type SettingsService,
} from '../services/settings.service.js';
import { sendCreated, sendSuccess } from '../utils/response.js';

function getRequiredParam(req: Request, key: string, label: string): string {
  const raw = req.params[key];
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new BadRequestError(`${label} is required`);
  }
  return raw.trim();
}

export class SettingsController {
  private readonly service: SettingsService;

  constructor(service: SettingsService = settingsService) {
    this.service = service;
  }

  public getOverview = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }
      const result = await this.service.getSettingsOverview(
        authReq.workspaceContext.workspaceId,
      );
      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  };

  public updateSettings = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }
      const result = await this.service.updateSettingsAndPreferences(
        authReq.workspaceContext.workspaceId,
        req.body as UpdateWorkspaceSettingsInput,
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

  public createApiKey = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }
      const result = await this.service.createApiKey(
        authReq.workspaceContext.workspaceId,
        req.body as CreateApiKeyInput,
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

  public revokeApiKey = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }
      const result = await this.service.revokeApiKey(
        authReq.workspaceContext.workspaceId,
        getRequiredParam(req, 'keyId', 'API key ID'),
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

  public upsertProviderSecret = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }
      const result = await this.service.upsertProviderSecret(
        authReq.workspaceContext.workspaceId,
        req.body as UpsertProviderSecretInput,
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

  public removeProviderSecret = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }
      const rawProvider = getRequiredParam(req, 'provider', 'Provider');
      const parsed = ExternalProviderKeyEnum.safeParse(rawProvider.toUpperCase());
      if (!parsed.success) {
        throw new BadRequestError(`Unsupported provider "${rawProvider}"`);
      }

      const result = await this.service.removeProviderSecret(
        authReq.workspaceContext.workspaceId,
        parsed.data,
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

export const settingsController = new SettingsController();
