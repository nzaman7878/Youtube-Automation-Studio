import { type NextFunction, type Request, type Response } from 'express';
import {
  AuditAction,
  AuditTarget,
  N8N_WEBHOOK_HEADERS,
  type CreateN8nTriggerSubscriptionInput,
  type DispatchN8nWebhookRequestInput,
  type EmitN8nTriggerEventRequestInput,
  type InstantiateN8nTemplateRequestInput,
  type ListN8nTemplatesQueryInput,
  type ListN8nTriggerSubscriptionsQueryInput,
  type ListWebhookDeliveriesQueryInput,
  type UpdateN8nTriggerSubscriptionInput,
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
  n8nTriggerDispatcher,
  type N8nTriggerDispatcherService,
} from '../services/n8n-trigger-dispatcher.service.js';
import {
  n8nTemplateService,
  type N8nTemplateService,
} from '../services/n8n-template.service.js';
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

  constructor(
    client: N8nClientService = n8nClientService,
    audit: IAuditService = auditService,
    webhooks: N8nWebhookService = n8nWebhookService,
    triggers: N8nTriggerDispatcherService = n8nTriggerDispatcher,
    templates: N8nTemplateService = n8nTemplateService,
  ) {
    this.client = client;
    this.audit = audit;
    this.webhooks = webhooks;
    this.triggers = triggers;
    this.templates = templates;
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
}

export const n8nController = new N8nController();
