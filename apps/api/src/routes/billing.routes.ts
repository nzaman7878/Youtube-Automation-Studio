import { Router, type NextFunction, type Request, type Response } from 'express';
import { ChangePlanSchema, Permission } from '@yt-studio/shared';
import { authenticate, type AuthenticatedRequest } from '../middlewares/auth.middleware.js';
import { requirePermission } from '../middlewares/rbac.middleware.js';
import { requireWorkspaceMember } from '../middlewares/workspace.middleware.js';
import { billingService } from '../services/billing.service.js';
import { sendSuccess } from '../utils/response.js';

export const billingRoutes = Router();

billingRoutes.get('/plans', (_req: Request, res: Response) => {
  return sendSuccess(res, { plans: billingService.listPlans() });
});

billingRoutes.get(
  '/usage',
  authenticate,
  requireWorkspaceMember,
  requirePermission(Permission.WORKSPACE_READ),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const snapshot = await billingService.getWorkspaceUsage(authReq.workspaceContext!.workspaceId);
      return sendSuccess(res, snapshot);
    } catch (error) {
      return next(error);
    }
  },
);

billingRoutes.post(
  '/plan',
  authenticate,
  requireWorkspaceMember,
  requirePermission(Permission.WORKSPACE_BILLING),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const body = ChangePlanSchema.parse(req.body);
      const snapshot = await billingService.changeWorkspacePlan(
        authReq.workspaceContext!.workspaceId,
        body.tier,
        authReq.authUser!.id,
      );
      return sendSuccess(res, snapshot);
    } catch (error) {
      return next(error);
    }
  },
);
