import { type NextFunction, type Request, type Response } from 'express';
import {
  type CreateCompetitorInput,
  type ListCompetitorsQueryInput,
  type SyncCompetitorInput,
} from '@yt-studio/shared';
import { BadRequestError, UnauthorizedError } from '../errors/app-error.js';
import { type AuthenticatedRequest } from '../middlewares/auth.middleware.js';
import { type ValidatedQueryRequest } from '../middlewares/validate.middleware.js';
import {
  competitorService,
  type CompetitorService,
} from '../services/competitor.service.js';
import { sendCreated, sendSuccess } from '../utils/response.js';

function getRequiredCompetitorId(req: Request): string {
  const raw = req.params['competitorId'];
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new BadRequestError('Competitor ID is required');
  }
  return raw.trim();
}

export class CompetitorController {
  private readonly service: CompetitorService;

  constructor(service: CompetitorService = competitorService) {
    this.service = service;
  }

  public list = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const query =
        (req as ValidatedQueryRequest<ListCompetitorsQueryInput>).validatedQuery ?? {
          page: 1,
          limit: 24,
        };
      const result = await this.service.listCompetitors(
        authReq.workspaceContext.workspaceId,
        query,
      );
      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  };

  public track = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const result = await this.service.trackCompetitor(
        authReq.workspaceContext.workspaceId,
        req.body as CreateCompetitorInput,
        {
          actorUserId: authReq.authUser?.id,
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      );
      sendCreated(res, result);
    } catch (err) {
      next(err);
    }
  };

  public sync = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const result = await this.service.syncCompetitor(
        authReq.workspaceContext.workspaceId,
        getRequiredCompetitorId(req),
        req.body as SyncCompetitorInput,
        {
          actorUserId: authReq.authUser?.id,
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      );
      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  };

  public remove = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const result = await this.service.removeCompetitor(
        authReq.workspaceContext.workspaceId,
        getRequiredCompetitorId(req),
        {
          actorUserId: authReq.authUser?.id,
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      );
      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  };
}

export const competitorController = new CompetitorController();
