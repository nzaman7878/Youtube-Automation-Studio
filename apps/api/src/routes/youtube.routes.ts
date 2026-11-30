import { Router, type RequestHandler } from 'express';
import {
  InitiateYouTubeOAuthSchema,
  ListUploadsPlaylistQuerySchema,
  ListWorkspaceChannelsQuerySchema,
  Permission,
  SyncChannelRequestSchema,
  UpdateChannelSettingsSchema,
  WorkspaceQuotaConfigSchema,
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
import { ChannelController, channelController } from '../controllers/channel.controller.js';
import { QuotaController, quotaController } from '../controllers/quota.controller.js';

export function createYouTubeRouter(
  oauthController: YouTubeOAuthController = youTubeOAuthController,
  workspaceMemberGuard: RequestHandler = requireWorkspaceMember,
  channelsCtrl: ChannelController = channelController,
  quotaCtrl: QuotaController = quotaController,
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

  router.post(
    '/channels/sync-all',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_WRITE),
    validateBody(SyncChannelRequestSchema),
    channelsCtrl.syncAll,
  );

  router.get(
    '/channels',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.CHANNEL_READ),
    validateQuery(ListWorkspaceChannelsQuerySchema),
    channelsCtrl.list,
  );

  router.get(
    '/channels/:channelId',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.CHANNEL_READ),
    channelsCtrl.getOne,
  );

  router.get(
    '/channels/:channelId/uploads',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.CHANNEL_READ),
    validateQuery(ListUploadsPlaylistQuerySchema),
    channelsCtrl.listUploads,
  );

  router.post(
    '/channels/:channelId/sync',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_WRITE),
    validateBody(SyncChannelRequestSchema),
    channelsCtrl.syncChannel,
  );

  router.patch(
    '/channels/:channelId',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.CHANNEL_CONNECT),
    validateBody(UpdateChannelSettingsSchema),
    channelsCtrl.update,
  );

  router.post(
    '/channels/:channelId/default',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.CHANNEL_CONNECT),
    channelsCtrl.setDefault,
  );

  router.post(
    '/channels/:channelId/refresh-token',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.CHANNEL_CONNECT),
    channelsCtrl.refreshToken,
  );

  router.delete(
    '/channels/:channelId',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.CHANNEL_CONNECT),
    channelsCtrl.disconnect,
  );

  router.get(
    '/quota',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.CHANNEL_READ),
    quotaCtrl.getStatus,
  );

  router.patch(
    '/quota/budget',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKSPACE_UPDATE),
    validateBody(WorkspaceQuotaConfigSchema),
    quotaCtrl.updateBudget,
  );

  return router;
}

export default createYouTubeRouter();
