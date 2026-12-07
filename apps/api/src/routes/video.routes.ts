import express, { Router, type RequestHandler } from 'express';
import {
  CreatePipelineVideoCardSchema,
  DispatchDueSchedulesRequestSchema,
  GetVideoQuerySchema,
  InitiateResumableUploadRequestSchema,
  ListScheduledVideosQuerySchema,
  ListVideoCategoriesQuerySchema,
  ListVideosQuerySchema,
  PatchVideoMetadataRequestSchema,
  Permission,
  PublishVideoNowRequestSchema,
  SaveVideoScriptRequestSchema,
  ScheduleVideoPublishRequestSchema,
  SyncVideosRequestSchema,
  TransitionVideoStageSchema,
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

  router.post(
    '/',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_WRITE),
    validateBody(CreatePipelineVideoCardSchema),
    controller.createDraft,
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
    '/scheduled',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_READ),
    validateQuery(ListScheduledVideosQuerySchema),
    controller.listScheduled,
  );

  router.post(
    '/schedule/dispatch',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_PUBLISH),
    validateBody(DispatchDueSchedulesRequestSchema),
    controller.dispatchDueSchedules,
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

  router.patch(
    '/:videoId/stage',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_WRITE),
    validateBody(TransitionVideoStageSchema),
    controller.transitionStage,
  );

  router.get(
    '/:videoId/script',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_READ),
    controller.getScript,
  );

  router.put(
    '/:videoId/script',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_WRITE),
    validateBody(SaveVideoScriptRequestSchema),
    controller.saveScript,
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

  router.post(
    '/:videoId/schedule',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_PUBLISH),
    validateBody(ScheduleVideoPublishRequestSchema),
    controller.schedulePublish,
  );

  router.delete(
    '/:videoId/schedule',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_PUBLISH),
    controller.cancelSchedule,
  );

  router.post(
    '/:videoId/publish',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_PUBLISH),
    validateBody(PublishVideoNowRequestSchema),
    controller.publishNow,
  );

  return router;
}

export default createVideoRouter();
