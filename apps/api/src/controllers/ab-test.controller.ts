import { type NextFunction, type Request, type Response } from 'express';
import {
  type ConcludeABTestInput,
  type CreateABTestInput,
  type ListABTestsQueryInput,
  type RecordVariantMetricsInput,
} from '@yt-studio/shared';
import { BadRequestError, UnauthorizedError } from '../errors/app-error.js';
import { type AuthenticatedRequest } from '../middlewares/auth.middleware.js';
import { type ValidatedQueryRequest } from '../middlewares/validate.middleware.js';
import { abTestService, type ABTestService } from '../services/ab-test.service.js';
import { sendCreated, sendSuccess } from '../utils/response.js';

function getRequiredParam(req: Request, key: string, label: string): string {
  const raw = req.params[key];
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new BadRequestError(`${label} is required`);
  }
  return raw.trim();
}

export class ABTestController {
  private readonly service: ABTestService;

  constructor(service: ABTestService = abTestService) {
    this.service = service;
  }

  public list = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const query =
        (req as ValidatedQueryRequest<ListABTestsQueryInput>).validatedQuery ?? {
          page: 1,
          limit: 24,
        };
      const result = await this.service.listABTests(
        authReq.workspaceContext.workspaceId,
        query,
      );
      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  };

  public create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const result = await this.service.createABTest(
        authReq.workspaceContext.workspaceId,
        req.body as CreateABTestInput,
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

  public start = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const result = await this.service.startTest(
        authReq.workspaceContext.workspaceId,
        getRequiredParam(req, 'testId', 'A/B test ID'),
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

  public rotate = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const result = await this.service.rotateVariant(
        authReq.workspaceContext.workspaceId,
        getRequiredParam(req, 'testId', 'A/B test ID'),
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

  public recordMetrics = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const result = await this.service.recordVariantMetrics(
        authReq.workspaceContext.workspaceId,
        getRequiredParam(req, 'testId', 'A/B test ID'),
        getRequiredParam(req, 'variantId', 'Variant ID'),
        req.body as RecordVariantMetricsInput,
      );
      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  };

  public conclude = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const result = await this.service.concludeTest(
        authReq.workspaceContext.workspaceId,
        getRequiredParam(req, 'testId', 'A/B test ID'),
        req.body as ConcludeABTestInput,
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

export const abTestController = new ABTestController();
