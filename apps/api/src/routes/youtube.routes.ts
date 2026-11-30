import { Router, type RequestHandler } from 'express';
import {
  InitiateYouTubeOAuthSchema,
  Permission,
  YouTubeOAuthCallbackQuerySchema,
  YouTubeOAuthExchangeSchema,
} from '@yt-studio/shared';
import { authenticate } from '../middlewares/auth.middleware.js';
import { requirePermission } from '../middlewares/rbac.middleware.js';
import { requireWorkspaceMember } from '../middlewares/workspace.middleware.js';
import { validateBody, validateQuery } from '../middlewares/validate.middleware.js';
import {
  YouTubeOAuthController,
  youTubeOAuthController,
} from '../controllers/youtube-oauth.controller.js';

export function createYouTubeRouter(
  oauthController: YouTubeOAuthController = youTubeOAuthController,
  workspaceMemberGuard: RequestHandler = requireWorkspaceMember,
): Router {
  const router = Router();

  router.post(
    '/oauth2/connect',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.CHANNEL_CONNECT),
    validateBody(InitiateYouTubeOAuthSchema),
    oauthController.initiateConnect,
  );

  router.get(
    '/oauth2/callback',
    validateQuery(YouTubeOAuthCallbackQuerySchema),
    oauthController.callbackGet,
  );

  router.post(
    '/oauth2/callback',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.CHANNEL_CONNECT),
    validateBody(YouTubeOAuthExchangeSchema),
    oauthController.callbackExchange,
  );

  return router;
}

export default createYouTubeRouter();
