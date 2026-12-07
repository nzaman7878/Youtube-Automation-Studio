import { type NextFunction, type Request, type Response } from 'express';
import {
  type CreateNotificationInput,
  type ListNotificationsQueryInput,
  type UpdateNotificationPreferencesInput,
} from '@yt-studio/shared';
import { BadRequestError, UnauthorizedError } from '../errors/app-error.js';
import { type AuthenticatedRequest } from '../middlewares/auth.middleware.js';
import { type ValidatedQueryRequest } from '../middlewares/validate.middleware.js';
import {
  notificationService,
  type NotificationService,
} from '../services/notification.service.js';
import { sendCreated, sendSuccess } from '../utils/response.js';

function getRequiredNotificationId(req: Request): string {
  const raw = req.params['notificationId'];
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new BadRequestError('Notification ID is required');
  }
  return raw.trim();
}

export class NotificationController {
  private readonly service: NotificationService;

  constructor(service: NotificationService = notificationService) {
    this.service = service;
  }

  public list = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const query =
        (req as ValidatedQueryRequest<ListNotificationsQueryInput>).validatedQuery ?? {
          page: 1,
          limit: 24,
        };
      const result = await this.service.listNotifications(
        authReq.workspaceContext.workspaceId,
        query,
      );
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

      const result = await this.service.dispatchNotification(
        authReq.workspaceContext.workspaceId,
        req.body as CreateNotificationInput,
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

  public markRead = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const result = await this.service.markRead(
        authReq.workspaceContext.workspaceId,
        getRequiredNotificationId(req),
      );
      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  };

  public markAllRead = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const result = await this.service.markAllRead(authReq.workspaceContext.workspaceId);
      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  };

  public updatePreferences = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const result = await this.service.updatePreferences(
        authReq.workspaceContext.workspaceId,
        req.body as UpdateNotificationPreferencesInput,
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

      const result = await this.service.deleteNotification(
        authReq.workspaceContext.workspaceId,
        getRequiredNotificationId(req),
      );
      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  };
}

export const notificationController = new NotificationController();
