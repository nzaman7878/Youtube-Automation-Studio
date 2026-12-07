import { Router, type RequestHandler } from 'express';
import {
  AttachAssetToVideoRequestSchema,
  CreateMediaAssetRequestSchema,
  ListMediaAssetsQuerySchema,
  Permission,
} from '@yt-studio/shared';
import { assetController, type AssetController } from '../controllers/asset.controller.js';
import { authenticate } from '../middlewares/auth.middleware.js';
import { requirePermission } from '../middlewares/rbac.middleware.js';
import { validateBody, validateQuery } from '../middlewares/validate.middleware.js';
import { requireWorkspaceMember } from '../middlewares/workspace.middleware.js';

export function createAssetRouter(
  controller: AssetController = assetController,
  workspaceMemberGuard: RequestHandler = requireWorkspaceMember,
): Router {
  const router = Router();

  router.get(
    '/',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_READ),
    validateQuery(ListMediaAssetsQuerySchema),
    controller.list,
  );

  router.post(
    '/',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_WRITE),
    validateBody(CreateMediaAssetRequestSchema),
    controller.create,
  );

  router.post(
    '/:assetId/attach',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_WRITE),
    validateBody(AttachAssetToVideoRequestSchema),
    controller.attach,
  );

  router.delete(
    '/:assetId',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_WRITE),
    controller.remove,
  );

  return router;
}

export const assetRoutes = createAssetRouter();
