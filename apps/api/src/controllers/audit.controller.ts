import { type Request, type Response, type NextFunction } from 'express';
import { type AuditLogQueryInput } from '@yt-studio/shared';
import { UnauthorizedError } from '../errors/app-error.js';
import { type AuthenticatedRequest } from '../middlewares/auth.middleware.js';
import { type ValidatedQueryRequest } from '../middlewares/validate.middleware.js';
import { auditService, type AuditService } from '../services/audit.service.js';
import { sendSuccess } from '../utils/response.js';

export class AuditController {
  private readonly service: AuditService;

  constructor(service: AuditService = auditService) {
    this.service = service;
  }

  public listWorkspaceLogs = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const query = ((req as ValidatedQueryRequest<AuditLogQueryInput>).validatedQuery ?? {
        page: 1,
        limit: 20,
      });

      const result = await this.service.listWorkspaceLogs(authReq.workspaceContext.workspaceId, query);
      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  };
}

export const auditController = new AuditController();
