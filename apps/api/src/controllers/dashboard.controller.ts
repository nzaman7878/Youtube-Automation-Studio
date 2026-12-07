import { type NextFunction, type Request, type Response } from 'express';
import { type DashboardOverviewQueryInput } from '@yt-studio/shared';
import { UnauthorizedError } from '../errors/app-error.js';
import { type AuthenticatedRequest } from '../middlewares/auth.middleware.js';
import { type ValidatedQueryRequest } from '../middlewares/validate.middleware.js';
import { dashboardService, type DashboardService } from '../services/dashboard.service.js';
import { sendSuccess } from '../utils/response.js';

export class DashboardController {
  private readonly service: DashboardService;

  constructor(service: DashboardService = dashboardService) {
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
        throw new UnauthorizedError();
      }

      const query =
        (req as ValidatedQueryRequest<DashboardOverviewQueryInput>).validatedQuery ?? {
          activityLimit: 8,
        };

      const overview = await this.service.getWorkspaceOverview(
        authReq.workspaceContext.workspaceId,
        query,
      );

      sendSuccess(res, { overview });
    } catch (err) {
      next(err);
    }
  };
}

export const dashboardController = new DashboardController();
