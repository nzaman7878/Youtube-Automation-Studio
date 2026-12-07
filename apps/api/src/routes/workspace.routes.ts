import { Router, type RequestHandler } from 'express';
import {
  AcceptInvitationSchema,
  AuditLogQuerySchema,
  CreateWorkspaceSchema,
  DashboardOverviewQuerySchema,
  InviteMemberSchema,
  Permission,
  UpdateMemberRoleSchema,
  UpdateWorkspaceSchema,
} from '@yt-studio/shared';
import { authenticate } from '../middlewares/auth.middleware.js';
import { requirePermission } from '../middlewares/rbac.middleware.js';
import { requireWorkspaceMember } from '../middlewares/workspace.middleware.js';
import { validateBody, validateQuery } from '../middlewares/validate.middleware.js';
import {
  WorkspaceController,
  workspaceController,
} from '../controllers/workspace.controller.js';
import { AuditController, auditController } from '../controllers/audit.controller.js';
import {
  DashboardController,
  dashboardController,
} from '../controllers/dashboard.controller.js';

export function createWorkspaceRouter(
  controller: WorkspaceController = workspaceController,
  workspaceMemberGuard: RequestHandler = requireWorkspaceMember,
  auditCtrl: AuditController = auditController,
  dashboardCtrl: DashboardController = dashboardController,
): Router {
  const router = Router();

  router.use(authenticate);

  router.post('/', validateBody(CreateWorkspaceSchema), controller.create);
  router.get('/', controller.listMine);
  router.post(
    '/invitations/accept',
    validateBody(AcceptInvitationSchema),
    controller.acceptInvitation,
  );

  router.get(
    '/:workspaceId',
    workspaceMemberGuard,
    requirePermission(Permission.WORKSPACE_READ),
    controller.getOne,
  );
  router.patch(
    '/:workspaceId',
    workspaceMemberGuard,
    requirePermission(Permission.WORKSPACE_UPDATE),
    validateBody(UpdateWorkspaceSchema),
    controller.update,
  );
  router.delete(
    '/:workspaceId',
    workspaceMemberGuard,
    requirePermission(Permission.WORKSPACE_DELETE),
    controller.remove,
  );

  router.post(
    '/:workspaceId/invitations',
    workspaceMemberGuard,
    requirePermission(Permission.MEMBER_MANAGE),
    validateBody(InviteMemberSchema),
    controller.inviteMember,
  );
  router.get(
    '/:workspaceId/invitations',
    workspaceMemberGuard,
    requirePermission(Permission.MEMBER_MANAGE),
    controller.listInvitations,
  );
  router.delete(
    '/:workspaceId/invitations/:invitationId',
    workspaceMemberGuard,
    requirePermission(Permission.MEMBER_MANAGE),
    controller.revokeInvitation,
  );

  router.patch(
    '/:workspaceId/members/:memberUserId',
    workspaceMemberGuard,
    requirePermission(Permission.MEMBER_MANAGE),
    validateBody(UpdateMemberRoleSchema),
    controller.updateMemberRole,
  );
  router.delete(
    '/:workspaceId/members/:memberUserId',
    workspaceMemberGuard,
    requirePermission(Permission.MEMBER_MANAGE),
    controller.removeMember,
  );

  router.get(
    '/:workspaceId/audit-logs',
    workspaceMemberGuard,
    requirePermission(Permission.AUDIT_READ),
    validateQuery(AuditLogQuerySchema),
    auditCtrl.listWorkspaceLogs,
  );

  router.get(
    '/:workspaceId/dashboard',
    workspaceMemberGuard,
    requirePermission(Permission.WORKSPACE_READ),
    validateQuery(DashboardOverviewQuerySchema),
    dashboardCtrl.getOverview,
  );

  return router;
}

export default createWorkspaceRouter();
