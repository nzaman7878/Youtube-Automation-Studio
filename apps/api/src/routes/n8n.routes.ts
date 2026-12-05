import { Router, type RequestHandler } from 'express';
import {
  CreateN8nTriggerSubscriptionSchema,
  DispatchN8nWebhookRequestSchema,
  EmitN8nTriggerEventRequestSchema,
  InstantiateN8nTemplateRequestSchema,
  ListN8nTemplatesQuerySchema,
  ListN8nTriggerSubscriptionsQuerySchema,
  ListWebhookDeliveriesQuerySchema,
  Permission,
  UpdateN8nTriggerSubscriptionSchema,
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

  // Workflow Trigger Subscriptions (new video, comment, schedule)
  router.get(
    '/triggers',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_READ),
    validateQuery(ListN8nTriggerSubscriptionsQuerySchema),
    controller.listTriggers,
  );

  router.post(
    '/triggers',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_MANAGE),
    validateBody(CreateN8nTriggerSubscriptionSchema),
    controller.createTrigger,
  );

  router.patch(
    '/triggers/:subscriptionId',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_MANAGE),
    validateBody(UpdateN8nTriggerSubscriptionSchema),
    controller.updateTrigger,
  );

  router.delete(
    '/triggers/:subscriptionId',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_MANAGE),
    controller.deleteTrigger,
  );

  router.post(
    '/triggers/emit',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_MANAGE),
    validateBody(EmitN8nTriggerEventRequestSchema),
    controller.emitTrigger,
  );

  // Curated Workflow Template Library
  router.get(
    '/templates',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_READ),
    validateQuery(ListN8nTemplatesQuerySchema),
    controller.listTemplates,
  );

  router.get(
    '/templates/:templateId',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_READ),
    controller.getTemplate,
  );

  router.post(
    '/templates/:templateId/instantiate',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_MANAGE),
    validateBody(InstantiateN8nTemplateRequestSchema),
    controller.instantiateTemplate,
  );

  return router;
}

export default createN8nRouter();
