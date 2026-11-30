import { Router, type RequestHandler } from 'express';
import {
  GetVideoQuerySchema,
  ListVideosQuerySchema,
  Permission,
  SyncVideosRequestSchema,
} from '@yt-studio/shared';
import { VideoController, videoController } from '../controllers/video.controller.js';
import { authenticate } from '../middlewares/auth.middleware.js';
import { requirePermission } from '../middlewares/rbac.middleware.js';
import { validateBody, validateQuery } from '../middlewares/validate.middleware.js';
import { requireWorkspaceMember } from '../middlewares/workspace.middleware.js';

export function createVideoRouter(
  controller: VideoController = videoController,
  workspaceMemberGuard: RequestHandler = requireWorkspaceMember,
): Router {
  const router = Router();

  router.get(
    '/',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_READ),
    validateQuery(ListVideosQuerySchema),
    controller.list,
  );

  router.get(
    '/:videoId',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_READ),
    validateQuery(GetVideoQuerySchema),
    controller.getOne,
  );

  router.post(
    '/sync',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_WRITE),
    validateBody(SyncVideosRequestSchema),
    controller.sync,
  );

  return router;
}

export default createVideoRouter();
