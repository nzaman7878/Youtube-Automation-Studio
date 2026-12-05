import { type NextFunction, type Request, type Response } from 'express';
import {
  AuditAction,
  AuditTarget,
  N8N_WEBHOOK_HEADERS,
  type DispatchN8nWebhookRequestInput,
  type ListWebhookDeliveriesQueryInput,
} from '@yt-studio/shared';
import { UnauthorizedError } from '../errors/app-error.js';
import { type AuthenticatedRequest } from '../middlewares/auth.middleware.js';
import { type ValidatedQueryRequest } from '../middlewares/validate.middleware.js';
import { auditService, type IAuditService } from '../services/audit.service.js';
import {
  n8nClientService,
  type N8nClientService,
} from '../services/n8n-client.service.js';
import {
  n8nWebhookService,
  type N8nWebhookService,
} from '../services/n8n-webhook.service.js';
import { sendSuccess } from '../utils/response.js';

function getWorkspaceContextId(req: Request): string {
  const authReq = req as AuthenticatedRequest;
  if (!authReq.workspaceContext) {
    throw new UnauthorizedError('Workspace context missing');
  }
  return authReq.workspaceContext.workspaceId;
}

export class N8nController {
  private readonly client: N8nClientService;
  private readonly audit: IAuditService;
  private readonly webhooks: N8nWebhookService;

  constructor(
    client: N8nClientService = n8nClientService,
    audit: IAuditService = auditService,
    webhooks: N8nWebhookService = n8nWebhookService,
  ) {
    this.client = client;
    this.audit = audit;
    this.webhooks = webhooks;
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
      const authReq = req as AuthenticatedRequest;
      const outcome = await this.webhooks.dispatchOutboundEvent(
        getWorkspaceContextId(req),
        req.body as DispatchN8nWebhookRequestInput,
        {
          actorUserId: authReq.authUser?.id,
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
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
}

export const n8nController = new N8nController();
