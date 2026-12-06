import { type NextFunction, type Request, type Response } from 'express';
import {
  AuditAction,
  AuditTarget,
  N8N_WEBHOOK_HEADERS,
  type CreateN8nCredentialRequestInput,
  type CreateN8nTriggerSubscriptionInput,
  type CreateN8nWorkflowRequestInput,
  type DispatchN8nWebhookRequestInput,
  type EmitN8nTriggerEventRequestInput,
  type ExportN8nWorkflowQueryInput,
  type ImportN8nWorkflowRequestInput,
  type InstantiateN8nTemplateRequestInput,
  type ListN8nCredentialsQueryInput,
  type ListN8nExecutionsQueryInput,
  type ListN8nTemplatesQueryInput,
  type ListN8nTriggerSubscriptionsQueryInput,
  type ListN8nWorkflowsQueryInput,
  type ListWebhookDeliveriesQueryInput,
  type ReplayN8nExecutionRequestInput,
  type ReplayWebhookDeliveryRequestInput,
  type RetryAllFailedDeliveriesRequestInput,
  type RollbackN8nWorkflowRequestInput,
  type SyncN8nExecutionsRequestInput,
  type UpdateN8nTriggerSubscriptionInput,
  type UpdateN8nWorkflowRequestInput,
} from '@yt-studio/shared';
import { BadRequestError, UnauthorizedError } from '../errors/app-error.js';
import { type AuthenticatedRequest } from '../middlewares/auth.middleware.js';
import { type ValidatedQueryRequest } from '../middlewares/validate.middleware.js';
import { auditService, type IAuditService } from '../services/audit.service.js';
import {
  n8nClientService,
  type N8nClientService,
} from '../services/n8n-client.service.js';
import {
  n8nCredentialService,
  type N8nCredentialService,
} from '../services/n8n-credential.service.js';
import {
  n8nExecutionService,
  type N8nExecutionService,
} from '../services/n8n-execution.service.js';
import {
  n8nTriggerDispatcher,
  type N8nTriggerDispatcherService,
} from '../services/n8n-trigger-dispatcher.service.js';
import {
  n8nTemplateService,
  type N8nTemplateService,
} from '../services/n8n-template.service.js';
import {
  n8nWorkflowService,
  type N8nWorkflowService,
} from '../services/n8n-workflow.service.js';
import {
  n8nWebhookService,
  type N8nWebhookService,
} from '../services/n8n-webhook.service.js';
import { sendCreated, sendSuccess } from '../utils/response.js';

function getWorkspaceContextId(req: Request): string {
  const authReq = req as AuthenticatedRequest;
  if (!authReq.workspaceContext) {
    throw new UnauthorizedError('Workspace context missing');
  }
  return authReq.workspaceContext.workspaceId;
}

function getAuditContext(req: Request) {
  const authReq = req as AuthenticatedRequest;
  return {
    actorUserId: authReq.authUser?.id,
    ipAddress: req.ip,
    userAgent: req.get('user-agent'),
  };
}

function getRequiredParam(req: Request, key: string, label: string): string {
  const raw = req.params[key];
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new BadRequestError(`${label} is required`);
  }
  return raw.trim();
}

export class N8nController {
  private readonly client: N8nClientService;
  private readonly audit: IAuditService;
  private readonly webhooks: N8nWebhookService;
  private readonly triggers: N8nTriggerDispatcherService;
  private readonly templates: N8nTemplateService;
  private readonly workflows: N8nWorkflowService;
  private readonly executions: N8nExecutionService;
  private readonly credentials: N8nCredentialService;

  constructor(
    client: N8nClientService = n8nClientService,
    audit: IAuditService = auditService,
    webhooks: N8nWebhookService = n8nWebhookService,
    triggers: N8nTriggerDispatcherService = n8nTriggerDispatcher,
    templates: N8nTemplateService = n8nTemplateService,
    workflows: N8nWorkflowService = n8nWorkflowService,
    executions: N8nExecutionService = n8nExecutionService,
    credentials: N8nCredentialService = n8nCredentialService,
  ) {
    this.client = client;
    this.audit = audit;
    this.webhooks = webhooks;
    this.triggers = triggers;
    this.templates = templates;
    this.workflows = workflows;
    this.executions = executions;
    this.credentials = credentials;
  }

  public getStatus = async (
    _req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const posture = this.client.getSecurityPosture();
      sendSuccess(res, { posture });
    } catch (err) {
      next(err);
    }
  };

  public probeHealth = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const workspaceId = getWorkspaceContextId(req);
      const authReq = req as AuthenticatedRequest;
      const health = await this.client.checkHealth();
      const posture = this.client.getSecurityPosture();

      await this.audit.recordSafe({
        workspaceId,
        userId: authReq.authUser?.id,
        action:
          health.status === 'unauthorized'
            ? AuditAction.REJECT
            : AuditAction.CREATE,
        targetType: AuditTarget.WORKFLOW,
        targetId: workspaceId,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
        metadata: {
          event: 'N8N_HEALTH_PROBED',
          status: health.status,
          livenessOk: health.livenessOk,
          apiKeyVerified: health.apiKeyVerified,
        },
      });

      sendSuccess(res, { health, posture });
    } catch (err) {
      next(err);
    }
  };

  public dispatchWebhook = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const outcome = await this.webhooks.dispatchOutboundEvent(
        getWorkspaceContextId(req),
        req.body as DispatchN8nWebhookRequestInput,
        getAuditContext(req),
      );
      sendSuccess(res, outcome, outcome.delivery['status'] === 'DELIVERED' ? 200 : 202);
    } catch (err) {
      next(err);
    }
  };

  public receiveInboundWebhook = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const rawReq = req as Request & { rawBody?: string };
      const ack = await this.webhooks.handleInboundWebhook({
        rawBody: rawReq.rawBody,
        parsedBody: req.body,
        signature: req.header(N8N_WEBHOOK_HEADERS.SIGNATURE),
        timestamp: req.header(N8N_WEBHOOK_HEADERS.TIMESTAMP),
        eventIdHeader: req.header(N8N_WEBHOOK_HEADERS.EVENT_ID),
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });
      sendSuccess(res, ack);
    } catch (err) {
      next(err);
    }
  };

  public listWebhookDeliveries = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const query =
        (req as ValidatedQueryRequest<ListWebhookDeliveriesQueryInput>).validatedQuery ?? {
          page: 1,
          limit: 20,
        };
      const result = await this.webhooks.listDeliveries(
        getWorkspaceContextId(req),
        query,
      );
      sendSuccess(res, result.deliveries, 200, { pagination: result.pagination });
    } catch (err) {
      next(err);
    }
  };

  public replayWebhookDelivery = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const outcome = await this.webhooks.replayDelivery(
        getWorkspaceContextId(req),
        getRequiredParam(req, 'deliveryId', 'Delivery ID'),
        (req.body ?? {}) as ReplayWebhookDeliveryRequestInput,
        getAuditContext(req),
      );
      sendSuccess(res, outcome, outcome.delivery['status'] === 'DELIVERED' ? 200 : 202);
    } catch (err) {
      next(err);
    }
  };

  public replayFailedDeliveries = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const result = await this.webhooks.replayAllFailedDeliveries(
        getWorkspaceContextId(req),
        (req.body ?? {}) as RetryAllFailedDeliveriesRequestInput,
        getAuditContext(req),
      );
      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  };

  public listTriggers = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const query =
        (req as ValidatedQueryRequest<ListN8nTriggerSubscriptionsQueryInput>)
          .validatedQuery ?? { page: 1, limit: 20 };
      const result = await this.triggers.listSubscriptions(
        getWorkspaceContextId(req),
        query,
      );
      sendSuccess(res, result.subscriptions, 200, { pagination: result.pagination });
    } catch (err) {
      next(err);
    }
  };

  public createTrigger = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const subscription = await this.triggers.createSubscription(
        getWorkspaceContextId(req),
        req.body as CreateN8nTriggerSubscriptionInput,
        getAuditContext(req),
      );
      sendCreated(res, { subscription });
    } catch (err) {
      next(err);
    }
  };

  public updateTrigger = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const subscription = await this.triggers.updateSubscription(
        getWorkspaceContextId(req),
        getRequiredParam(req, 'subscriptionId', 'Trigger Subscription ID'),
        req.body as UpdateN8nTriggerSubscriptionInput,
        getAuditContext(req),
      );
      sendSuccess(res, { subscription });
    } catch (err) {
      next(err);
    }
  };

  public deleteTrigger = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      await this.triggers.deleteSubscription(
        getWorkspaceContextId(req),
        getRequiredParam(req, 'subscriptionId', 'Trigger Subscription ID'),
        getAuditContext(req),
      );
      sendSuccess(res, { deleted: true });
    } catch (err) {
      next(err);
    }
  };

  public emitTrigger = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const body = req.body as EmitN8nTriggerEventRequestInput;
      const result = await this.triggers.emitTriggerEvent(
        {
          workspaceId: getWorkspaceContextId(req),
          eventType: body.eventType,
          channelId: body.channelId,
          data: body.data,
        },
        getAuditContext(req),
      );
      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  };

  public listTemplates = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const query =
        (req as ValidatedQueryRequest<ListN8nTemplatesQueryInput>).validatedQuery ?? {};
      const templates = this.templates.listTemplates(query);
      sendSuccess(res, templates);
    } catch (err) {
      next(err);
    }
  };

  public getTemplate = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const template = this.templates.getTemplate(
        getRequiredParam(req, 'templateId', 'Template ID'),
      );
      sendSuccess(res, { template });
    } catch (err) {
      next(err);
    }
  };

  public instantiateTemplate = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const result = await this.templates.instantiateTemplate(
        getWorkspaceContextId(req),
        getRequiredParam(req, 'templateId', 'Template ID'),
        req.body as InstantiateN8nTemplateRequestInput,
        getAuditContext(req),
      );
      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  };

  public listWorkflows = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const query =
        (req as ValidatedQueryRequest<ListN8nWorkflowsQueryInput>).validatedQuery ?? {
          page: 1,
          limit: 20,
          syncRemote: false,
        };
      const result = await this.workflows.listWorkflows(
        getWorkspaceContextId(req),
        query,
      );
      sendSuccess(res, result.workflows, 200, {
        pagination: result.pagination,
        summary: result.summary,
      });
    } catch (err) {
      next(err);
    }
  };

  public createWorkflow = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const result = await this.workflows.createWorkflow(
        getWorkspaceContextId(req),
        req.body as CreateN8nWorkflowRequestInput,
        getAuditContext(req),
      );
      sendCreated(res, result);
    } catch (err) {
      next(err);
    }
  };

  public getWorkflow = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const refreshRemote = req.query['refresh'] === 'true';
      const workflow = await this.workflows.getWorkflow(
        getWorkspaceContextId(req),
        getRequiredParam(req, 'workflowId', 'Workflow ID'),
        { refreshRemote },
      );
      sendSuccess(res, { workflow });
    } catch (err) {
      next(err);
    }
  };

  public updateWorkflow = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const workflow = await this.workflows.updateWorkflow(
        getWorkspaceContextId(req),
        getRequiredParam(req, 'workflowId', 'Workflow ID'),
        req.body as UpdateN8nWorkflowRequestInput,
        getAuditContext(req),
      );
      sendSuccess(res, { workflow });
    } catch (err) {
      next(err);
    }
  };

  public activateWorkflow = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const workflow = await this.workflows.setWorkflowActive(
        getWorkspaceContextId(req),
        getRequiredParam(req, 'workflowId', 'Workflow ID'),
        true,
        getAuditContext(req),
      );
      sendSuccess(res, { workflow });
    } catch (err) {
      next(err);
    }
  };

  public deactivateWorkflow = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const workflow = await this.workflows.setWorkflowActive(
        getWorkspaceContextId(req),
        getRequiredParam(req, 'workflowId', 'Workflow ID'),
        false,
        getAuditContext(req),
      );
      sendSuccess(res, { workflow });
    } catch (err) {
      next(err);
    }
  };

  public deleteWorkflow = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const result = await this.workflows.deleteWorkflow(
        getWorkspaceContextId(req),
        getRequiredParam(req, 'workflowId', 'Workflow ID'),
        getAuditContext(req),
      );
      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  };

  public listWorkflowVersions = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const history = await this.workflows.listWorkflowVersions(
        getWorkspaceContextId(req),
        getRequiredParam(req, 'workflowId', 'Workflow ID'),
      );
      sendSuccess(res, history);
    } catch (err) {
      next(err);
    }
  };

  public rollbackWorkflow = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const result = await this.workflows.rollbackWorkflow(
        getWorkspaceContextId(req),
        getRequiredParam(req, 'workflowId', 'Workflow ID'),
        req.body as RollbackN8nWorkflowRequestInput,
        getAuditContext(req),
      );
      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  };

  public exportWorkflow = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const query =
        (req as ValidatedQueryRequest<ExportN8nWorkflowQueryInput>).validatedQuery ?? {
          includeHistory: true,
          refreshRemote: false,
        };
      const bundle = await this.workflows.exportWorkflow(
        getWorkspaceContextId(req),
        getRequiredParam(req, 'workflowId', 'Workflow ID'),
        query,
        getAuditContext(req),
      );
      sendSuccess(res, { bundle });
    } catch (err) {
      next(err);
    }
  };

  public importWorkflow = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const result = await this.workflows.importWorkflow(
        getWorkspaceContextId(req),
        req.body as ImportN8nWorkflowRequestInput,
        getAuditContext(req),
      );
      sendCreated(res, result);
    } catch (err) {
      next(err);
    }
  };

  public listExecutions = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const query =
        (req as ValidatedQueryRequest<ListN8nExecutionsQueryInput>).validatedQuery ?? {
          page: 1,
          limit: 20,
          syncRemote: false,
        };
      const result = await this.executions.listExecutions(
        getWorkspaceContextId(req),
        query,
      );
      sendSuccess(res, result.executions, 200, {
        pagination: result.pagination,
        summary: result.summary,
      });
    } catch (err) {
      next(err);
    }
  };

  public listWorkflowExecutions = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const query =
        (req as ValidatedQueryRequest<ListN8nExecutionsQueryInput>).validatedQuery ?? {
          page: 1,
          limit: 20,
          syncRemote: false,
        };
      const result = await this.executions.listExecutions(
        getWorkspaceContextId(req),
        {
          ...query,
          workflowId: getRequiredParam(req, 'workflowId', 'Workflow ID'),
        },
      );
      sendSuccess(res, result.executions, 200, {
        pagination: result.pagination,
        summary: result.summary,
      });
    } catch (err) {
      next(err);
    }
  };

  public syncExecutions = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const result = await this.executions.syncExecutions(
        getWorkspaceContextId(req),
        req.body as SyncN8nExecutionsRequestInput,
        getAuditContext(req),
      );
      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  };

  public getExecution = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const refreshRemote = req.query['refresh'] === 'true';
      const execution = await this.executions.getExecution(
        getWorkspaceContextId(req),
        getRequiredParam(req, 'executionId', 'Execution ID'),
        { refreshRemote },
      );
      sendSuccess(res, { execution });
    } catch (err) {
      next(err);
    }
  };

  public retryExecution = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const execution = await this.executions.retryExecution(
        getWorkspaceContextId(req),
        getRequiredParam(req, 'executionId', 'Execution ID'),
        (req.body ?? {}) as ReplayN8nExecutionRequestInput,
        getAuditContext(req),
      );
      sendSuccess(res, { execution });
    } catch (err) {
      next(err);
    }
  };

  public getCustomNodesManifest = async (
    _req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const manifest = this.credentials.getPlatformExtensionManifest();
      sendSuccess(res, { manifest });
    } catch (err) {
      next(err);
    }
  };

  public listCredentials = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const query =
        (req as ValidatedQueryRequest<ListN8nCredentialsQueryInput>).validatedQuery ?? {
          page: 1,
          limit: 20,
        };
      const result = await this.credentials.listCredentials(
        getWorkspaceContextId(req),
        query,
      );
      sendSuccess(res, result.credentials, 200, { pagination: result.pagination });
    } catch (err) {
      next(err);
    }
  };

  public provisionCredential = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const credential = await this.credentials.provisionCredential(
        getWorkspaceContextId(req),
        req.body as CreateN8nCredentialRequestInput,
        getAuditContext(req),
      );
      sendCreated(res, { credential });
    } catch (err) {
      next(err);
    }
  };

  public deleteCredential = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const result = await this.credentials.deleteCredential(
        getWorkspaceContextId(req),
        getRequiredParam(req, 'credentialId', 'Credential ID'),
        getAuditContext(req),
      );
      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  };
}

export const n8nController = new N8nController();
