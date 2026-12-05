import { type NextFunction, type Request, type Response } from 'express';
import { AuditAction, AuditTarget } from '@yt-studio/shared';
import { UnauthorizedError } from '../errors/app-error.js';
import { type AuthenticatedRequest } from '../middlewares/auth.middleware.js';
import { auditService, type IAuditService } from '../services/audit.service.js';
import {
  n8nClientService,
  type N8nClientService,
} from '../services/n8n-client.service.js';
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

  constructor(client: N8nClientService = n8nClientService, audit: IAuditService = auditService) {
    this.client = client;
    this.audit = audit;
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
}

export const n8nController = new N8nController();
