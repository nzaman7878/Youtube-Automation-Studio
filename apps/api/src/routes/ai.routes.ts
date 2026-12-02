import { Router, type RequestHandler } from 'express';
import {
  AiUsageSummaryQuerySchema,
  ListAiAuditsQuerySchema,
  Permission,
} from '@yt-studio/shared';
import { AiController, aiController } from '../controllers/ai.controller.js';
import { authenticate } from '../middlewares/auth.middleware.js';
import { requirePermission } from '../middlewares/rbac.middleware.js';
import { validateQuery } from '../middlewares/validate.middleware.js';
import { requireWorkspaceMember } from '../middlewares/workspace.middleware.js';

export function createAiRouter(
  controller: AiController = aiController,
  workspaceMemberGuard: RequestHandler = requireWorkspaceMember,
): Router {
  const router = Router();

  router.get(
    '/providers',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.ANALYTICS_READ),
    controller.getProviders,
  );

  router.get(
    '/usage',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.ANALYTICS_READ),
    validateQuery(AiUsageSummaryQuerySchema),
    controller.getUsage,
  );

  router.get(
    '/audits',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.ANALYTICS_READ),
    validateQuery(ListAiAuditsQuerySchema),
    controller.listAudits,
  );

  router.get(
    '/audits/:auditId',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.ANALYTICS_READ),
    controller.getAudit,
  );

  return router;
}

export default createAiRouter();
