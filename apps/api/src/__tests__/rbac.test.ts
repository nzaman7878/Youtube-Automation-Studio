import { describe, it, expect } from 'vitest';
import express, { type Request, type Response, type NextFunction } from 'express';
import request from 'supertest';
import { Permission, UserRole } from '@yt-studio/shared';
import { signAccessToken } from '../utils/jwt.js';
import { authenticate, type AuthenticatedRequest } from '../middlewares/auth.middleware.js';
import {
  requireMinimumRole,
  requirePermission,
  requireRole,
} from '../middlewares/rbac.middleware.js';
import { errorMiddleware } from '../middlewares/error.middleware.js';
import { sendSuccess } from '../utils/response.js';

function createRbacTestApp() {
  const app = express();
  app.use(express.json());

  app.get(
    '/analytics',
    authenticate,
    requirePermission(Permission.ANALYTICS_READ),
    (_req, res) => {
      sendSuccess(res, { access: 'analytics' });
    },
  );

  app.post(
    '/videos',
    authenticate,
    requirePermission(Permission.VIDEO_WRITE, Permission.VIDEO_PUBLISH),
    (_req, res) => {
      sendSuccess(res, { access: 'publish' });
    },
  );

  app.post(
    '/channels/connect',
    authenticate,
    requireMinimumRole(UserRole.ADMIN),
    (_req, res) => {
      sendSuccess(res, { access: 'channel-connect' });
    },
  );

  app.delete(
    '/workspace',
    authenticate,
    requireRole(UserRole.OWNER),
    (_req, res) => {
      sendSuccess(res, { access: 'workspace-delete' });
    },
  );

  // Route simulating workspace-scoped role override (e.g., global EDITOR who is ADMIN in a workspace)
  app.post(
    '/workspace-scoped/channel',
    authenticate,
    (req: Request, _res: Response, next: NextFunction) => {
      const overrideRole = req.headers['x-test-workspace-role'] as UserRole | undefined;
      if (overrideRole) {
        (req as AuthenticatedRequest).workspaceContext = {
          workspaceId: 'ws-1',
          role: overrideRole,
        };
      }
      next();
    },
    requirePermission(Permission.CHANNEL_CONNECT),
    (_req, res) => {
      sendSuccess(res, { access: 'scoped-channel-connect' });
    },
  );

  app.use(errorMiddleware);
  return app;
}

function tokenFor(role: UserRole): string {
  return signAccessToken({
    sub: `user-${role.toLowerCase()}`,
    email: `${role.toLowerCase()}@example.com`,
    role,
  });
}

describe('Phase 20: RBAC Middleware Enforcement', () => {
  const rbacApp = createRbacTestApp();

  it('rejects unauthenticated requests with 401 UNAUTHORIZED', async () => {
    const res = await request(rbacApp).get('/analytics');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('allows VIEWER to read analytics but blocks video writes and channel connects (403)', async () => {
    const viewerToken = tokenFor(UserRole.VIEWER);

    const readRes = await request(rbacApp)
      .get('/analytics')
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(readRes.status).toBe(200);

    const writeRes = await request(rbacApp)
      .post('/videos')
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(writeRes.status).toBe(403);
    expect(writeRes.body.error.code).toBe('FORBIDDEN');

    const channelRes = await request(rbacApp)
      .post('/channels/connect')
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(channelRes.status).toBe(403);
  });

  it('allows EDITOR to publish videos but blocks ADMIN and OWNER actions', async () => {
    const editorToken = tokenFor(UserRole.EDITOR);

    const publishRes = await request(rbacApp)
      .post('/videos')
      .set('Authorization', `Bearer ${editorToken}`);
    expect(publishRes.status).toBe(200);

    const channelRes = await request(rbacApp)
      .post('/channels/connect')
      .set('Authorization', `Bearer ${editorToken}`);
    expect(channelRes.status).toBe(403);

    const deleteRes = await request(rbacApp)
      .delete('/workspace')
      .set('Authorization', `Bearer ${editorToken}`);
    expect(deleteRes.status).toBe(403);
  });

  it('allows ADMIN to connect channels via requireMinimumRole but blocks OWNER-only workspace delete', async () => {
    const adminToken = tokenFor(UserRole.ADMIN);

    const channelRes = await request(rbacApp)
      .post('/channels/connect')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(channelRes.status).toBe(200);

    const deleteRes = await request(rbacApp)
      .delete('/workspace')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(deleteRes.status).toBe(403);
  });

  it('grants OWNER full access across all protected routes', async () => {
    const ownerToken = tokenFor(UserRole.OWNER);

    const channelRes = await request(rbacApp)
      .post('/channels/connect')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(channelRes.status).toBe(200);

    const deleteRes = await request(rbacApp)
      .delete('/workspace')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(deleteRes.status).toBe(200);
  });

  it('prioritizes workspaceContext.role over global authUser.role when workspace context is present', async () => {
    // Global role is VIEWER, but workspace-scoped role is ADMIN -> allowed
    const viewerToken = tokenFor(UserRole.VIEWER);
    const elevatedInWorkspace = await request(rbacApp)
      .post('/workspace-scoped/channel')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('X-Test-Workspace-Role', UserRole.ADMIN);
    expect(elevatedInWorkspace.status).toBe(200);

    // Global role is OWNER, but workspace-scoped role is VIEWER -> blocked
    const ownerToken = tokenFor(UserRole.OWNER);
    const restrictedInWorkspace = await request(rbacApp)
      .post('/workspace-scoped/channel')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Test-Workspace-Role', UserRole.VIEWER);
    expect(restrictedInWorkspace.status).toBe(403);
  });
});
