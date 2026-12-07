import { Router, type RequestHandler } from 'express';
import {
  CreateOrIngestCommentRequestSchema,
  ListCommentsQuerySchema,
  ModerateCommentRequestSchema,
  Permission,
  SaveCommentReplyRequestSchema,
} from '@yt-studio/shared';
import { commentController, type CommentController } from '../controllers/comment.controller.js';
import { authenticate } from '../middlewares/auth.middleware.js';
import { requirePermission } from '../middlewares/rbac.middleware.js';
import { validateBody, validateQuery } from '../middlewares/validate.middleware.js';
import { requireWorkspaceMember } from '../middlewares/workspace.middleware.js';

export function createCommentRouter(
  controller: CommentController = commentController,
  workspaceMemberGuard: RequestHandler = requireWorkspaceMember,
): Router {
  const router = Router();

  router.get(
    '/',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.COMMENT_READ),
    validateQuery(ListCommentsQuerySchema),
    controller.list,
  );

  router.post(
    '/',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.COMMENT_MODERATE),
    validateBody(CreateOrIngestCommentRequestSchema),
    controller.ingest,
  );

  router.post(
    '/:commentId/moderate',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.COMMENT_MODERATE),
    validateBody(ModerateCommentRequestSchema),
    controller.moderate,
  );

  router.post(
    '/:commentId/reply',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.COMMENT_MODERATE),
    validateBody(SaveCommentReplyRequestSchema),
    controller.reply,
  );

  return router;
}

export const commentRoutes = createCommentRouter();
