import { Router, type RequestHandler } from 'express';
import {
  GetChannelAnalyticsOverviewQuerySchema,
  GetVideoAnalyticsQuerySchema,
  Permission,
} from '@yt-studio/shared';
import {
  analyticsController,
  type AnalyticsController,
} from '../controllers/analytics.controller.js';
import { authenticate } from '../middlewares/auth.middleware.js';
import { requirePermission } from '../middlewares/rbac.middleware.js';
import { validateQuery } from '../middlewares/validate.middleware.js';
import { requireWorkspaceMember } from '../middlewares/workspace.middleware.js';

export function createAnalyticsRouter(
  controller: AnalyticsController = analyticsController,
  workspaceMemberGuard: RequestHandler = requireWorkspaceMember,
): Router {
  const router = Router();

  router.get(
    '/channel',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.ANALYTICS_READ),
    validateQuery(GetChannelAnalyticsOverviewQuerySchema),
    controller.getChannelOverview,
  );

  router.get(
    '/videos/:videoId',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.ANALYTICS_READ),
    validateQuery(GetVideoAnalyticsQuerySchema),
    controller.getVideoAnalytics,
  );

  return router;
}

export const analyticsRoutes = createAnalyticsRouter();
