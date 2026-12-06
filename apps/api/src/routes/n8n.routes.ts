import { Router, type RequestHandler } from 'express';
import {
  CreateN8nCredentialRequestSchema,
  CreateN8nTriggerSubscriptionSchema,
  CreateN8nWorkflowRequestSchema,
  DispatchN8nWebhookRequestSchema,
  EmitN8nTriggerEventRequestSchema,
  ExportN8nWorkflowQuerySchema,
  ImportN8nWorkflowRequestSchema,
  InstantiateN8nTemplateRequestSchema,
  ListN8nCredentialsQuerySchema,
  ListN8nExecutionsQuerySchema,
  ListN8nTemplatesQuerySchema,
  ListN8nTriggerSubscriptionsQuerySchema,
  ListN8nWorkflowsQuerySchema,
  ListWebhookDeliveriesQuerySchema,
  Permission,
  ReplayN8nExecutionRequestSchema,
  ReplayWebhookDeliveryRequestSchema,
  RetryAllFailedDeliveriesRequestSchema,
  RollbackN8nWorkflowRequestSchema,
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

  router.post(
    '/webhooks/deliveries/replay-failed',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_MANAGE),
    validateBody(RetryAllFailedDeliveriesRequestSchema),
    controller.replayFailedDeliveries,
  );

  router.post(
    '/webhooks/deliveries/:deliveryId/replay',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_MANAGE),
    validateBody(ReplayWebhookDeliveryRequestSchema),
    controller.replayWebhookDelivery,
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

  router.post(
    '/workflows/import',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_MANAGE),
    validateBody(ImportN8nWorkflowRequestSchema),
    controller.importWorkflow,
  );

  router.get(
    '/workflows/:workflowId',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_READ),
    controller.getWorkflow,
  );

  router.get(
    '/workflows/:workflowId/versions',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_READ),
    controller.listWorkflowVersions,
  );

  router.post(
    '/workflows/:workflowId/rollback',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_MANAGE),
    validateBody(RollbackN8nWorkflowRequestSchema),
    controller.rollbackWorkflow,
  );

  router.get(
    '/workflows/:workflowId/export',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_READ),
    validateQuery(ExportN8nWorkflowQuerySchema),
    controller.exportWorkflow,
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

  router.post(
    '/executions/:executionId/retry',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_MANAGE),
    validateBody(ReplayN8nExecutionRequestSchema),
    controller.retryExecution,
  );

  router.get(
    '/workflows/:workflowId/executions',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_READ),
    validateQuery(ListN8nExecutionsQuerySchema),
    controller.listWorkflowExecutions,
  );

  // Custom n8n Platform Nodes & Encrypted Credentials
  router.get(
    '/nodes/custom',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_READ),
    controller.getCustomNodesManifest,
  );

  router.get(
    '/credentials',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_READ),
    validateQuery(ListN8nCredentialsQuerySchema),
    controller.listCredentials,
  );

  router.post(
    '/credentials',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_MANAGE),
    validateBody(CreateN8nCredentialRequestSchema),
    controller.provisionCredential,
  );

  router.delete(
    '/credentials/:credentialId',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_MANAGE),
    controller.deleteCredential,
  );

  return router;
}

export default createN8nRouter();
