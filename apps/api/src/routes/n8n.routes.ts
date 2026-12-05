import { Router, type RequestHandler } from 'express';
import { Permission } from '@yt-studio/shared';
import { N8nController, n8nController } from '../controllers/n8n.controller.js';
import { authenticate } from '../middlewares/auth.middleware.js';
import { requirePermission } from '../middlewares/rbac.middleware.js';
import { requireWorkspaceMember } from '../middlewares/workspace.middleware.js';

export function createN8nRouter(
  controller: N8nController = n8nController,
  workspaceMemberGuard: RequestHandler = requireWorkspaceMember,
): Router {
  const router = Router();

  router.get(
    '/status',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_READ),
    controller.getStatus,
  );

  router.get(
    '/health',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_MANAGE),
    controller.probeHealth,
  );

  return router;
}

export default createN8nRouter();
