import { Router, type RequestHandler } from 'express';
import {
  ConcludeABTestRequestSchema,
  CreateABTestRequestSchema,
  ListABTestsQuerySchema,
  Permission,
  RecordVariantMetricsRequestSchema,
} from '@yt-studio/shared';
import {
  abTestController,
  type ABTestController,
} from '../controllers/ab-test.controller.js';
import { authenticate } from '../middlewares/auth.middleware.js';
import { requirePermission } from '../middlewares/rbac.middleware.js';
import { validateBody, validateQuery } from '../middlewares/validate.middleware.js';
import { requireWorkspaceMember } from '../middlewares/workspace.middleware.js';

export function createABTestRouter(
  controller: ABTestController = abTestController,
  workspaceMemberGuard: RequestHandler = requireWorkspaceMember,
): Router {
  const router = Router();

  router.get(
    '/',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_READ),
    validateQuery(ListABTestsQuerySchema),
    controller.list,
  );

  router.post(
    '/',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_WRITE),
    validateBody(CreateABTestRequestSchema),
    controller.create,
  );

  router.post(
    '/:testId/start',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_WRITE),
    controller.start,
  );

  router.post(
    '/:testId/rotate',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_WRITE),
    controller.rotate,
  );

  router.post(
    '/:testId/variants/:variantId/metrics',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_WRITE),
    validateBody(RecordVariantMetricsRequestSchema),
    controller.recordMetrics,
  );

  router.post(
    '/:testId/conclude',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_PUBLISH),
    validateBody(ConcludeABTestRequestSchema),
    controller.conclude,
  );

  return router;
}

export const abTestRoutes = createABTestRouter();
