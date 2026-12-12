import { Router, type RequestHandler } from 'express';
import {
  CreateApiKeyRequestSchema,
  Permission,
  UpdateWorkspaceSettingsRequestSchema,
  UpsertProviderSecretRequestSchema,
} from '@yt-studio/shared';
import {
  settingsController,
  type SettingsController,
} from '../controllers/settings.controller.js';
import { authenticate } from '../middlewares/auth.middleware.js';
import { requirePermission } from '../middlewares/rbac.middleware.js';
import { validateBody } from '../middlewares/validate.middleware.js';
import { requireWorkspaceMember } from '../middlewares/workspace.middleware.js';

export function createSettingsRouter(
  controller: SettingsController = settingsController,
  workspaceMemberGuard: RequestHandler = requireWorkspaceMember,
): Router {
  const router = Router();

  router.get(
    '/',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKSPACE_READ),
    controller.getOverview,
  );

  router.patch(
    '/',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKSPACE_UPDATE),
    validateBody(UpdateWorkspaceSettingsRequestSchema),
    controller.updateSettings,
  );

  router.post(
    '/api-keys',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKSPACE_UPDATE),
    validateBody(CreateApiKeyRequestSchema),
    controller.createApiKey,
  );

  router.delete(
    '/api-keys/:keyId',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKSPACE_UPDATE),
    controller.revokeApiKey,
  );

  router.put(
    '/provider-secrets',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKSPACE_UPDATE),
    validateBody(UpsertProviderSecretRequestSchema),
    controller.upsertProviderSecret,
  );

  router.delete(
    '/provider-secrets/:provider',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKSPACE_UPDATE),
    controller.removeProviderSecret,
  );

  return router;
}

export const settingsRoutes = createSettingsRouter();
