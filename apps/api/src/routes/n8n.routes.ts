import { Router, type RequestHandler } from 'express';
import {
  CreateN8nTriggerSubscriptionSchema,
  CreateN8nWorkflowRequestSchema,
  DispatchN8nWebhookRequestSchema,
  EmitN8nTriggerEventRequestSchema,
  InstantiateN8nTemplateRequestSchema,
  ListN8nExecutionsQuerySchema,
  ListN8nTemplatesQuerySchema,
  ListN8nTriggerSubscriptionsQuerySchema,
  ListN8nWorkflowsQuerySchema,
  ListWebhookDeliveriesQuerySchema,
  Permission,
  SyncN8nExecutionsRequestSchema,
  UpdateN8nTriggerSubscriptionSchema,
  UpdateN8nWorkflowRequestSchema,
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

  // Live Workflow CRUD via n8n REST API
  router.get(
    '/workflows',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_READ),
    validateQuery(ListN8nWorkflowsQuerySchema),
    controller.listWorkflows,
  );

  router.post(
    '/workflows',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_MANAGE),
    validateBody(CreateN8nWorkflowRequestSchema),
    controller.createWorkflow,
  );

  router.get(
    '/workflows/:workflowId',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_READ),
    controller.getWorkflow,
  );

  router.put(
    '/workflows/:workflowId',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_MANAGE),
    validateBody(UpdateN8nWorkflowRequestSchema),
    controller.updateWorkflow,
  );

  router.post(
    '/workflows/:workflowId/activate',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_MANAGE),
    controller.activateWorkflow,
  );

  router.post(
    '/workflows/:workflowId/deactivate',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_MANAGE),
    controller.deactivateWorkflow,
  );

  router.delete(
    '/workflows/:workflowId',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_MANAGE),
    controller.deleteWorkflow,
  );

  // Execution Run History & Per-Node Logs
  router.get(
    '/executions',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_READ),
    validateQuery(ListN8nExecutionsQuerySchema),
    controller.listExecutions,
  );

  router.post(
    '/executions/sync',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_MANAGE),
    validateBody(SyncN8nExecutionsRequestSchema),
    controller.syncExecutions,
  );

  router.get(
    '/executions/:executionId',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_READ),
    controller.getExecution,
  );

  router.get(
    '/workflows/:workflowId/executions',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_READ),
    validateQuery(ListN8nExecutionsQuerySchema),
    controller.listWorkflowExecutions,
  );

  return router;
}

export default createN8nRouter();
