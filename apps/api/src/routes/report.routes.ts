import { Router, type RequestHandler } from 'express';
import {
  GenerateReportRequestSchema,
  ListReportsQuerySchema,
  Permission,
} from '@yt-studio/shared';
import {
  reportController,
  type ReportController,
} from '../controllers/report.controller.js';
import { authenticate } from '../middlewares/auth.middleware.js';
import { requirePermission } from '../middlewares/rbac.middleware.js';
import {
  validateBody,
  validateQuery,
} from '../middlewares/validate.middleware.js';
import { requireWorkspaceMember } from '../middlewares/workspace.middleware.js';

export function createReportRouter(
  controller: ReportController = reportController,
  workspaceMemberGuard: RequestHandler = requireWorkspaceMember,
): Router {
  const router = Router();

  router.get(
    '/',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.ANALYTICS_READ),
    validateQuery(ListReportsQuerySchema),
    controller.listReports,
  );

  router.post(
    '/export',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.ANALYTICS_READ),
    validateBody(GenerateReportRequestSchema),
    controller.generateReport,
  );

  router.get(
    '/:reportId/download',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.ANALYTICS_READ),
    controller.downloadReport,
  );

  router.delete(
    '/:reportId',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKSPACE_UPDATE),
    controller.deleteReport,
  );

  return router;
}

export const reportRoutes = createReportRouter();
