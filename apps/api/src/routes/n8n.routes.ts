import { Router, type RequestHandler } from 'express';
import {
  DispatchN8nWebhookRequestSchema,
  ListWebhookDeliveriesQuerySchema,
  Permission,
} from '@yt-studio/shared';
import { N8nController, n8nController } from '../controllers/n8n.controller.js';
import { authenticate } from '../middlewares/auth.middleware.js';
import { requirePermission } from '../middlewares/rbac.middleware.js';
import { validateBody, validateQuery } from '../middlewares/validate.middleware.js';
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

  // Inbound callback endpoint authenticated via HMAC-SHA256 signature & replay window
  router.post('/webhooks/inbound', controller.receiveInboundWebhook);

  router.post(
    '/webhooks/dispatch',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_MANAGE),
    validateBody(DispatchN8nWebhookRequestSchema),
    controller.dispatchWebhook,
  );

  router.get(
    '/webhooks/deliveries',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_READ),
    validateQuery(ListWebhookDeliveriesQuerySchema),
    controller.listWebhookDeliveries,
  );

  return router;
}

export default createN8nRouter();
