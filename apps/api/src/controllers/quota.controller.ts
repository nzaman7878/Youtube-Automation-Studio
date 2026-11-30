import { type NextFunction, type Request, type Response } from 'express';
import { type WorkspaceQuotaConfig } from '@yt-studio/shared';
import { UnauthorizedError } from '../errors/app-error.js';
import { type AuthenticatedRequest } from '../middlewares/auth.middleware.js';
import {
  quotaTrackerService,
  type QuotaTrackerService,
} from '../services/quota-tracker.service.js';
import { sendSuccess } from '../utils/response.js';

export class QuotaController {
  private readonly service: QuotaTrackerService;

  constructor(service: QuotaTrackerService = quotaTrackerService) {
    this.service = service;
  }

  public getStatus = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const quota = await this.service.getWorkspaceQuotaStatus(authReq.workspaceContext.workspaceId);
      sendSuccess(res, { quota });
    } catch (err) {
      next(err);
    }
  };

  public updateBudget = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const quota = await this.service.updateWorkspaceQuotaBudget(
        authReq.workspaceContext.workspaceId,
        req.body as WorkspaceQuotaConfig,
        {
          actorUserId: authReq.authUser?.id,
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      );
      sendSuccess(res, { quota });
    } catch (err) {
      next(err);
    }
  };
}

export const quotaController = new QuotaController();
