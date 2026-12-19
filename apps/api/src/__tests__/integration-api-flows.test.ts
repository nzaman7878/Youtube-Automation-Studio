import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { AuditAction, VideoPipelineStatus } from '@yt-studio/shared';
import { app } from '../app.js';
import { channelRepository } from '../repositories/channel.repository.js';
import { startTestMongo, type TestMongoHandle } from '../test/mongo-harness.js';

describe('Phase 100: End-to-End API + MongoDB Integration Flows (app + Mongoose repositories)', () => {
  let mongo: TestMongoHandle;

  beforeAll(async () => {
    mongo = await startTestMongo();
  }, 60_000);

  afterAll(async () => {
    await mongo?.stop();
  });

  beforeEach(async () => {
    await mongo.clearCollections();
  });

  it('executes full Auth registration, login, CSRF-guarded refresh rotation, /me, and logout against real MongoDB', async () => {
    const healthRes = await request(app).get('/api/v1/health');
    expect(healthRes.status).toBe(200);
    expect(healthRes.body.data.services.database).toBe('connected');

    const regRes = await request(app).post('/api/v1/auth/register').send({
      email: 'int-owner@example.com',
      name: 'Integration Owner',
      password: 'StrongPassword123!',
    });
    expect(regRes.status).toBe(201);
    expect(regRes.body.data.user.email).toBe('int-owner@example.com');
    expect(regRes.body.data.user).not.toHaveProperty('passwordHash');

    // Duplicate email triggers Conflict against persisted MongoDB UserModel
    const dupRes = await request(app).post('/api/v1/auth/register').send({
      email: 'int-owner@example.com',
      name: 'Duplicate',
      password: 'StrongPassword123!',
    });
    expect(dupRes.status).toBe(409);

    const agent = request.agent(app);
    const loginRes = await agent.post('/api/v1/auth/login').send({
      email: 'int-owner@example.com',
      password: 'StrongPassword123!',
    });
    expect(loginRes.status).toBe(200);
    const accessToken = loginRes.body.data.accessToken as string;
    const csrfToken = loginRes.body.data.csrfToken as string;
    expect(accessToken).toBeTruthy();
    expect(csrfToken).toBeTruthy();

    const meRes = await agent
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${accessToken}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.data.user.email).toBe('int-owner@example.com');

    // CSRF-guarded refresh rotation hits persisted RefreshTokenModel
    const refreshRes = await agent
      .post('/api/v1/auth/refresh')
      .set('x-csrf-token', csrfToken);
    expect(refreshRes.status).toBe(200);
    expect(refreshRes.body.data.accessToken).toBeTruthy();
    const rotatedCsrf = refreshRes.body.data.csrfToken as string;

    // Logout revokes session family in MongoDB
    const logoutRes = await agent
      .post('/api/v1/auth/logout')
      .set('x-csrf-token', rotatedCsrf);
    expect(logoutRes.status).toBe(200);

    const postLogoutRefresh = await agent
      .post('/api/v1/auth/refresh')
      .set('x-csrf-token', rotatedCsrf);
    expect(postLogoutRefresh.status).toBe(401);
  });

  it('persists Workspaces, API Keys, Videos, AuditLogs, Public REST API & MCP key verify end-to-end in MongoDB', async () => {
    // 1. Register & login workspace owner
    await request(app).post('/api/v1/auth/register').send({
      email: 'ws-owner@example.com',
      name: 'Workspace Owner',
      password: 'StrongPassword123!',
    });
    const ownerLogin = await request(app).post('/api/v1/auth/login').send({
      email: 'ws-owner@example.com',
      password: 'StrongPassword123!',
    });
    const ownerToken = ownerLogin.body.data.accessToken as string;

    // 2. Register second user to verify strict DB tenant isolation
    await request(app).post('/api/v1/auth/register').send({
      email: 'outsider@example.com',
      name: 'Outsider',
      password: 'StrongPassword123!',
    });
    const outsiderLogin = await request(app).post('/api/v1/auth/login').send({
      email: 'outsider@example.com',
      password: 'StrongPassword123!',
    });
    const outsiderToken = outsiderLogin.body.data.accessToken as string;

    // 3. Create Workspace in MongoDB
    const wsRes = await request(app)
      .post('/api/v1/workspaces')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Integration Channel Group', slug: 'int-channel-group' });
    expect(wsRes.status).toBe(201);
    const workspaceId = wsRes.body.data.workspace.id as string;

    const outsiderForbidden = await request(app)
      .get(`/api/v1/workspaces/${workspaceId}`)
      .set('Authorization', `Bearer ${outsiderToken}`);
    expect(outsiderForbidden.status).toBe(403);

    // 4. Persist connected Channel & Draft Video in MongoDB
    const channel = await channelRepository.upsertConnectedChannel({
      workspaceId,
      youtubeChannelId: 'UCapiFlowTestChan0000001',
      metadata: {
        title: 'API Integration Channel',
        description: 'Live DB channel',
        subscriberCount: 1200,
        videoCount: 5,
        viewCount: 18000,
        defaultLanguage: 'en',
      },
      quotaBudget: {
        allocatedDailyUnits: 10000,
        usedTodayUnits: 0,
        lastResetDatePst: '2026-12-16',
      },
      credentials: {
        accessTokenEncrypted: {
          iv: 'iv-1',
          ciphertext: 'ct-1',
          tag: 'tag-1',
          encryptedAt: new Date(),
        },
        refreshTokenEncrypted: {
          iv: 'iv-2',
          ciphertext: 'ct-2',
          tag: 'tag-2',
          encryptedAt: new Date(),
        },
        tokenExpiresAt: new Date(Date.now() + 3_600_000),
        scopes: ['https://www.googleapis.com/auth/youtube'],
      },
      isDefault: true,
    });
    const channelId = String(channel._id);

    const videoCreate = await request(app)
      .post('/api/v1/videos')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        channelId,
        title: 'Initial Draft Title',
        description: 'Stored in real MongoDB',
        status: VideoPipelineStatus.SCRIPTING,
      });
    expect(videoCreate.status).toBe(201);
    const videoId = videoCreate.body.data.video.id as string;

    // 5. Issue workspace API key via /settings/api-keys and exercise /api/v1/public + /api/v1/mcp
    const keyRes = await request(app)
      .post('/api/v1/settings/api-keys')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        name: 'Public + MCP Key',
        scopes: ['videos:read', 'videos:write', 'mcp:read'],
      });
    expect(keyRes.status).toBe(201);
    const plaintextKey = keyRes.body.data.plaintextKeyOnce as string;
    const keyId = keyRes.body.data.apiKey.id as string;
    expect(plaintextKey).toMatch(/^ytk_live_/);

    const mcpVerify = await request(app)
      .post('/api/v1/mcp/auth/verify')
      .set('Authorization', `Bearer ${plaintextKey}`)
      .send({});
    expect(mcpVerify.status).toBe(200);
    expect(mcpVerify.body.data.workspaceId).toBe(workspaceId);

    const publicVideos = await request(app)
      .get('/api/v1/public/videos')
      .set('x-api-key', plaintextKey);
    expect(publicVideos.status).toBe(200);
    expect(publicVideos.body.data.videos).toHaveLength(1);

    const publicPatch = await request(app)
      .patch(`/api/v1/public/videos/${videoId}/metadata`)
      .set('x-api-key', plaintextKey)
      .send({
        title: 'Updated via Real DB Public API',
        tags: ['integration', 'mongodb'],
        syncToYouTube: false,
      });
    expect(publicPatch.status).toBe(200);
    expect(publicPatch.body.data.video.metadata.title).toBe('Updated via Real DB Public API');

    // Verify AuditLogModel persisted the API mutation
    const auditLogs = await request(app)
      .get(`/api/v1/workspaces/${workspaceId}/audit-logs`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(auditLogs.status).toBe(200);
    const actions = (auditLogs.body.data.items as Array<{ action: string }>).map((a) => a.action);
    expect(actions).toContain(AuditAction.UPDATE);

    // 6. Revoking API key in MongoDB immediately blocks Public & MCP verification
    const revokeRes = await request(app)
      .delete(`/api/v1/settings/api-keys/${keyId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId);
    expect(revokeRes.status).toBe(200);

    const revokedMcp = await request(app)
      .post('/api/v1/mcp/auth/verify')
      .set('Authorization', `Bearer ${plaintextKey}`)
      .send({});
    expect(revokedMcp.status).toBe(401);
  });
});
