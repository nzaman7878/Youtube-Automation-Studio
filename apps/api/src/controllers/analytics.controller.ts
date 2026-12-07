import { type NextFunction, type Request, type Response } from 'express';
import { type GetChannelAnalyticsOverviewQueryInput } from '@yt-studio/shared';
import { UnauthorizedError } from '../errors/app-error.js';
import { type AuthenticatedRequest } from '../middlewares/auth.middleware.js';
import { type ValidatedQueryRequest } from '../middlewares/validate.middleware.js';
import { analyticsService, type AnalyticsService } from '../services/analytics.service.js';
import { sendSuccess } from '../utils/response.js';

export class AnalyticsController {
  private readonly service: AnalyticsService;

  constructor(service: AnalyticsService = analyticsService) {
    this.service = service;
  }

  public getChannelOverview = async (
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
        (req as ValidatedQueryRequest<GetChannelAnalyticsOverviewQueryInput>)
          .validatedQuery ?? { window: '28D' };

      const result = await this.service.getChannelOverview(
        authReq.workspaceContext.workspaceId,
        query,
      );
      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  };
}

export const analyticsController = new AnalyticsController();
