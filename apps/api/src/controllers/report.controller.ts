import { type NextFunction, type Request, type Response } from 'express';
import {
  type GenerateReportInput,
  type ListReportsQueryInput,
} from '@yt-studio/shared';
import { BadRequestError, UnauthorizedError } from '../errors/app-error.js';
import { type AuthenticatedRequest } from '../middlewares/auth.middleware.js';
import { type ValidatedQueryRequest } from '../middlewares/validate.middleware.js';
import {
  reportService,
  type ReportService,
} from '../services/report.service.js';
import { sendCreated, sendSuccess } from '../utils/response.js';

function getRequiredParam(req: Request, key: string, label: string): string {
  const raw = req.params[key];
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new BadRequestError(`${label} is required`);
  }
  return raw.trim();
}

export class ReportController {
  private readonly service: ReportService;

  constructor(service: ReportService = reportService) {
    this.service = service;
  }

  public listReports = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const query =
        (req as ValidatedQueryRequest<ListReportsQueryInput>).validatedQuery ?? {
          page: 1,
          limit: 20,
        };

      const result = await this.service.listReports(
        authReq.workspaceContext.workspaceId,
        query,
      );
      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  };

  public generateReport = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext || !authReq.authUser) {
        throw new UnauthorizedError('Authentication and workspace context required');
      }

      const result = await this.service.generateReport(
        authReq.workspaceContext.workspaceId,
        authReq.authUser.id,
        req.body as GenerateReportInput,
        {
          actorUserId: authReq.authUser.id,
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      );
      sendCreated(res, result);
    } catch (err) {
      next(err);
    }
  };

  public downloadReport = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const reportId = getRequiredParam(req, 'reportId', 'Report ID');
      const result = await this.service.downloadReport(
        authReq.workspaceContext.workspaceId,
        reportId,
      );

      res.setHeader('Content-Type', result.mimeType);
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${result.filename}"`,
      );
      res.setHeader('Content-Length', String(result.buffer.length));
      res.status(200).send(result.buffer);
    } catch (err) {
      next(err);
    }
  };

  public deleteReport = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const reportId = getRequiredParam(req, 'reportId', 'Report ID');
      const result = await this.service.deleteReport(
        authReq.workspaceContext.workspaceId,
        reportId,
        authReq.authUser?.id,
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

export const reportController = new ReportController();
