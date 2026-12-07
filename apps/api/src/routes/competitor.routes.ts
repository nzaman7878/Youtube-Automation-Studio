import { Router, type RequestHandler } from 'express';
import {
  CreateCompetitorRequestSchema,
  ListCompetitorsQuerySchema,
  Permission,
  SyncCompetitorRequestSchema,
} from '@yt-studio/shared';
import {
  competitorController,
  type CompetitorController,
} from '../controllers/competitor.controller.js';
import { authenticate } from '../middlewares/auth.middleware.js';
import { requirePermission } from '../middlewares/rbac.middleware.js';
import { validateBody, validateQuery } from '../middlewares/validate.middleware.js';
import { requireWorkspaceMember } from '../middlewares/workspace.middleware.js';

export function createCompetitorRouter(
  controller: CompetitorController = competitorController,
  workspaceMemberGuard: RequestHandler = requireWorkspaceMember,
): Router {
  const router = Router();

  router.get(
    '/',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.ANALYTICS_READ),
    validateQuery(ListCompetitorsQuerySchema),
    controller.list,
  );

  router.post(
    '/',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_WRITE),
    validateBody(CreateCompetitorRequestSchema),
    controller.track,
  );

  router.post(
    '/:competitorId/sync',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_WRITE),
    validateBody(SyncCompetitorRequestSchema),
    controller.sync,
  );

  router.delete(
    '/:competitorId',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_WRITE),
    controller.remove,
  );

  return router;
}

export const competitorRoutes = createCompetitorRouter();
