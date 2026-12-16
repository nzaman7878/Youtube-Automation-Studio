import { Router, type RequestHandler } from 'express';
import {
  GetChannelAnalyticsOverviewQuerySchema,
  ListVideosQuerySchema,
  PatchVideoMetadataRequestSchema,
  Permission,
  ScheduleVideoPublishRequestSchema,
} from '@yt-studio/shared';
import {
  publicApiController,
  type PublicApiController,
} from '../controllers/public.controller.js';
import {
  authenticateApiKey,
  requireAnyApiKeyScope,
  requireApiKeyScope,
} from '../middlewares/api-key.middleware.js';
import { requirePermission } from '../middlewares/rbac.middleware.js';
import {
  validateBody,
  validateQuery,
} from '../middlewares/validate.middleware.js';

export function createPublicApiRouter(
  controller: PublicApiController = publicApiController,
  apiKeyGuard: RequestHandler = authenticateApiKey,
): Router {
  const router = Router();

  // Public developer discovery endpoints
  router.get('/openapi.json', controller.getOpenApiSpec);
  router.get('/docs', controller.getPublicDocs);

  // Scoped workspace API-key endpoints
  router.get('/me', apiKeyGuard, controller.getKeyIdentity);

  router.get(
    '/channels',
    apiKeyGuard,
    requireAnyApiKeyScope('videos:read', 'analytics:read'),
    requirePermission(Permission.CHANNEL_READ),
    controller.listChannels,
  );

  router.get(
    '/videos',
    apiKeyGuard,
    requireApiKeyScope('videos:read'),
    requirePermission(Permission.VIDEO_READ),
    validateQuery(ListVideosQuerySchema),
    controller.listVideos,
  );

  router.patch(
    '/videos/:videoId/metadata',
    apiKeyGuard,
    requireApiKeyScope('videos:write'),
    requirePermission(Permission.VIDEO_WRITE),
    validateBody(PatchVideoMetadataRequestSchema),
    controller.updateVideoMetadata,
  );

  router.post(
    '/videos/:videoId/schedule',
    apiKeyGuard,
    requireApiKeyScope('videos:write'),
    requirePermission(Permission.VIDEO_PUBLISH),
    validateBody(ScheduleVideoPublishRequestSchema),
    controller.schedulePublish,
  );

  router.get(
    '/analytics/channel',
    apiKeyGuard,
    requireApiKeyScope('analytics:read'),
    requirePermission(Permission.ANALYTICS_READ),
    validateQuery(GetChannelAnalyticsOverviewQuerySchema),
    controller.getChannelAnalytics,
  );

  return router;
}

export function createMcpAuthRouter(
  controller: PublicApiController = publicApiController,
  apiKeyGuard: RequestHandler = authenticateApiKey,
): Router {
  const router = Router();
  router.post('/auth/verify', apiKeyGuard, controller.verifyMcpKey);
  return router;
}

export const publicApiRoutes = createPublicApiRouter();
export const mcpAuthRoutes = createMcpAuthRouter();
