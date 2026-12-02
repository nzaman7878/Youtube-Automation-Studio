import { type NextFunction, type Request, type Response } from 'express';
import {
  type AiUsageSummaryQueryInput,
  type ListAiAuditsQueryInput,
} from '@yt-studio/shared';
import { BadRequestError, UnauthorizedError } from '../errors/app-error.js';
import { type AuthenticatedRequest } from '../middlewares/auth.middleware.js';
import { type ValidatedQueryRequest } from '../middlewares/validate.middleware.js';
import {
  llmCostTrackingService,
  type LlmCostTrackingService,
} from '../services/llm-cost-tracking.service.js';
import { sendSuccess } from '../utils/response.js';

function getWorkspaceContextId(req: Request): string {
  const authReq = req as AuthenticatedRequest;
  if (!authReq.workspaceContext) {
    throw new UnauthorizedError('Workspace context missing');
  }
  return authReq.workspaceContext.workspaceId;
}

function getRequiredParam(req: Request, key: string, label: string): string {
  const raw = req.params[key];
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new BadRequestError(`${label} is required`);
  }
  return raw.trim();
}

export class AiController {
  private readonly service: LlmCostTrackingService;

  constructor(service: LlmCostTrackingService = llmCostTrackingService) {
    this.service = service;
  }

  public getProviders = (_req: Request, res: Response, next: NextFunction): void => {
    try {
      sendSuccess(res, this.service.getProviderCatalog());
    } catch (err) {
      next(err);
    }
  };

  public getUsage = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const query =
        (req as ValidatedQueryRequest<AiUsageSummaryQueryInput>).validatedQuery ?? {};
      const usage = await this.service.getUsageSummary(
        getWorkspaceContextId(req),
        query,
      );
      sendSuccess(res, { usage });
    } catch (err) {
      next(err);
    }
  };

  public listAudits = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const query =
        (req as ValidatedQueryRequest<ListAiAuditsQueryInput>).validatedQuery ?? {
          page: 1,
          limit: 20,
        };
      const result = await this.service.listAudits(getWorkspaceContextId(req), query);
      sendSuccess(res, result.audits, 200, { pagination: result.pagination });
    } catch (err) {
      next(err);
    }
  };

  public getAudit = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const audit = await this.service.getAudit(
        getWorkspaceContextId(req),
        getRequiredParam(req, 'auditId', 'Audit ID'),
      );
      sendSuccess(res, { audit });
    } catch (err) {
      next(err);
    }
  };
}

export const aiController = new AiController();
