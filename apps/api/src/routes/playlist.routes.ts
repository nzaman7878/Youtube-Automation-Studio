import { Router, type RequestHandler } from 'express';
import {
  AddPlaylistItemRequestSchema,
  CreatePlaylistRequestSchema,
  ListPlaylistsQuerySchema,
  Permission,
  ReorderPlaylistItemRequestSchema,
  SyncPlaylistsRequestSchema,
  UpdatePlaylistRequestSchema,
} from '@yt-studio/shared';
import { PlaylistController, playlistController } from '../controllers/playlist.controller.js';
import { authenticate } from '../middlewares/auth.middleware.js';
import { requirePermission } from '../middlewares/rbac.middleware.js';
import { validateBody, validateQuery } from '../middlewares/validate.middleware.js';
import { requireWorkspaceMember } from '../middlewares/workspace.middleware.js';

export function createPlaylistRouter(
  controller: PlaylistController = playlistController,
  workspaceMemberGuard: RequestHandler = requireWorkspaceMember,
): Router {
  const router = Router();

  router.get(
    '/',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_READ),
    validateQuery(ListPlaylistsQuerySchema),
    controller.list,
  );

  router.get(
    '/:playlistId',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_READ),
    controller.getOne,
  );

  router.post(
    '/sync',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_WRITE),
    validateBody(SyncPlaylistsRequestSchema),
    controller.sync,
  );

  router.post(
    '/',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_WRITE),
    validateBody(CreatePlaylistRequestSchema),
    controller.create,
  );

  router.patch(
    '/:playlistId',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_WRITE),
    validateBody(UpdatePlaylistRequestSchema),
    controller.update,
  );

  router.delete(
    '/:playlistId',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_WRITE),
    controller.remove,
  );

  router.post(
    '/:playlistId/items',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_WRITE),
    validateBody(AddPlaylistItemRequestSchema),
    controller.addItem,
  );

  router.patch(
    '/:playlistId/items/:itemId',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_WRITE),
    validateBody(ReorderPlaylistItemRequestSchema),
    controller.reorderItem,
  );

  router.delete(
    '/:playlistId/items/:itemId',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_WRITE),
    controller.removeItem,
  );

  return router;
}

export default createPlaylistRouter();
