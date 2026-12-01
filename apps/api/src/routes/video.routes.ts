import express, { Router, type RequestHandler } from 'express';
import {
  GetVideoQuerySchema,
  InitiateResumableUploadRequestSchema,
  ListVideoCategoriesQuerySchema,
  ListVideosQuerySchema,
  PatchVideoMetadataRequestSchema,
  Permission,
  SyncVideosRequestSchema,
  UploadChunkQuerySchema,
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
    '/categories',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_READ),
    validateQuery(ListVideoCategoriesQuerySchema),
    controller.listCategories,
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

  router.post(
    '/upload/initiate',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_WRITE),
    validateBody(InitiateResumableUploadRequestSchema),
    controller.initiateUpload,
  );

  router.put(
    '/:videoId/upload/chunk',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_WRITE),
    express.raw({ type: ['application/octet-stream', 'video/*'], limit: '32mb' }),
    validateQuery(UploadChunkQuerySchema),
    controller.uploadChunk,
  );

  router.get(
    '/:videoId/upload/status',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_READ),
    controller.getUploadStatus,
  );

  router.patch(
    '/:videoId/metadata',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_WRITE),
    validateBody(PatchVideoMetadataRequestSchema),
    controller.updateMetadata,
  );

  router.put(
    '/:videoId/thumbnail',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_WRITE),
    express.raw({
      type: ['image/jpeg', 'image/png', 'image/jpg', 'application/octet-stream'],
      limit: '3mb',
    }),
    controller.uploadThumbnail,
  );

  return router;
}

export default createVideoRouter();
