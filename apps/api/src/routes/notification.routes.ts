import { Router, type RequestHandler } from 'express';
import {
  CreateNotificationRequestSchema,
  ListNotificationsQuerySchema,
  Permission,
  UpdateNotificationPreferencesRequestSchema,
} from '@yt-studio/shared';
import {
  notificationController,
  type NotificationController,
} from '../controllers/notification.controller.js';
import { authenticate } from '../middlewares/auth.middleware.js';
import { requirePermission } from '../middlewares/rbac.middleware.js';
import { validateBody, validateQuery } from '../middlewares/validate.middleware.js';
import { requireWorkspaceMember } from '../middlewares/workspace.middleware.js';

export function createNotificationRouter(
  controller: NotificationController = notificationController,
  workspaceMemberGuard: RequestHandler = requireWorkspaceMember,
): Router {
  const router = Router();

  router.get(
    '/',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKSPACE_READ),
    validateQuery(ListNotificationsQuerySchema),
    controller.list,
  );

  router.post(
    '/',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_WRITE),
    validateBody(CreateNotificationRequestSchema),
    controller.create,
  );

  router.post(
    '/read-all',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKSPACE_READ),
    controller.markAllRead,
  );

  router.put(
    '/preferences',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKSPACE_UPDATE),
    validateBody(UpdateNotificationPreferencesRequestSchema),
    controller.updatePreferences,
  );

  router.patch(
    '/:notificationId/read',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKSPACE_READ),
    controller.markRead,
  );

  router.delete(
    '/:notificationId',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_WRITE),
    controller.remove,
  );

  return router;
}

export const notificationRoutes = createNotificationRouter();
