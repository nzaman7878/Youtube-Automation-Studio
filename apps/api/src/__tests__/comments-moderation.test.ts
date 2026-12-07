import { beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import {
  CommentCategory,
  ModerationStatus,
  PrivacyStatus,
  SubscriptionTier,
  UserRole,
  VideoPipelineStatus,
  type CommentDraftReply,
  type ListCommentsQueryInput,
} from '@yt-studio/shared';
import { AuditLogModel, type IAuditLogDocument } from '../models/audit-log.model.js';
import { ChannelModel, type IChannelDocument } from '../models/channel.model.js';
import { CommentModel, type ICommentDocument } from '../models/comment.model.js';
import { VideoModel, type IVideoDocument } from '../models/video.model.js';
import { WorkspaceModel, type IWorkspaceDocument } from '../models/workspace.model.js';
import {
  type AuditLogPage,
  type CreateAuditLogRecord,
  type IAuditLogRepository,
} from '../repositories/audit-log.repository.js';
import { type PaginatedResult } from '../repositories/base.repository.js';
import {
  type ChannelSettingsPatch,
  type ChannelSyncStatePatch,
  type IChannelRepository,
  type UpsertConnectedChannelRecord,
} from '../repositories/channel.repository.js';
import {
  type CreateCommentRecord,
  type ICommentRepository,
  type UpdateCommentModerationPatch,
} from '../repositories/comment.repository.js';
import {
  type CreateDraftVideoRecord,
  type IVideoRepository,
  type UpdateUploadSessionPatch,
  type UpsertSyncedVideoRecord,
} from '../repositories/video.repository.js';
import {
  type CreateWorkspaceRecord,
  type IWorkspaceRepository,
} from '../repositories/workspace.repository.js';
import { CommentController } from '../controllers/comment.controller.js';
import { errorMiddleware } from '../middlewares/error.middleware.js';
import { requestIdMiddleware } from '../middlewares/request-id.middleware.js';
import { createRequireWorkspaceMember } from '../middlewares/workspace.middleware.js';
import { createCommentRouter } from '../routes/comment.routes.js';
import { AuditService } from '../services/audit.service.js';
import { CommentService } from '../services/comment.service.js';
import { signAccessToken } from '../utils/jwt.js';

class InMemoryCommentRepository implements ICommentRepository {
  public comments: ICommentDocument[] = [];

  public async upsertComment(data: CreateCommentRecord): Promise<ICommentDocument> {
    const existing = this.comments.find(
      (c) =>
        c.workspaceId === data.workspaceId &&
        c.youtubeCommentId === data.youtubeCommentId &&
        !c.isDeleted,
    );
    if (existing) {
      existing.text = data.text;
      existing.author = data.author;
      existing.likeCount = data.likeCount;
      existing.category = data.category;
      existing.sentimentScore = data.sentimentScore;
      return existing;
    }

    const doc = new CommentModel({
      ...data,
      isDeleted: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    this.comments.push(doc);
    return doc;
  }

  public async findByIdInWorkspace(
    workspaceId: string,
    commentId: string,
  ): Promise<ICommentDocument | null> {
    return (
      this.comments.find(
        (c) =>
          String(c._id) === commentId &&
          c.workspaceId === workspaceId &&
          !c.isDeleted,
      ) ?? null
    );
  }

  public async listByWorkspace(
    workspaceId: string,
    query: Partial<ListCommentsQueryInput> = {},
  ): Promise<PaginatedResult<ICommentDocument>> {
    const filtered = this.comments.filter((item) => {
      if (item.workspaceId !== workspaceId || item.isDeleted) return false;
      if (query.channelId && item.channelId !== query.channelId) return false;
      if (query.videoId && item.videoId !== query.videoId) return false;
      if (query.moderationStatus && item.moderationStatus !== query.moderationStatus) {
        return false;
      }
      if (query.category && item.category !== query.category) return false;
      if (query.search?.trim()) {
        const needle = query.search.trim().toLowerCase();
        const matchesText = item.text.toLowerCase().includes(needle);
        const matchesAuthor = item.author.displayName.toLowerCase().includes(needle);
        if (!matchesText && !matchesAuthor) return false;
      }
      return true;
    });

    const page = query.page ?? 1;
    const limit = query.limit ?? 24;
    const start = (page - 1) * limit;
    const data = filtered.slice(start, start + limit);

    return {
      data,
      total: filtered.length,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(filtered.length / limit)),
    };
  }

  public async updateModeration(
    workspaceId: string,
    commentId: string,
    patch: UpdateCommentModerationPatch,
  ): Promise<ICommentDocument | null> {
    const doc = await this.findByIdInWorkspace(workspaceId, commentId);
    if (!doc) return null;
    doc.moderationStatus = patch.moderationStatus;
    if (patch.category !== undefined) doc.category = patch.category;
    if (patch.moderationNote !== undefined) doc.moderationNote = patch.moderationNote;
    return doc;
  }

  public async updateReply(
    workspaceId: string,
    commentId: string,
    draftReply: CommentDraftReply,
    moderationStatus: ModerationStatus,
  ): Promise<ICommentDocument | null> {
    const doc = await this.findByIdInWorkspace(workspaceId, commentId);
    if (!doc) return null;
    doc.draftReply = draftReply;
    doc.moderationStatus = moderationStatus;
    return doc;
  }
}

class InMemoryChannelRepository implements IChannelRepository {
  public channels: IChannelDocument[] = [];
  public async findById(id: string) {
    return this.channels.find((c) => String(c._id) === id && !c.isDeleted) ?? null;
  }
  public async findByIdInWorkspace(workspaceId: string, channelId: string) {
    return (
      this.channels.find(
        (c) =>
          String(c._id) === channelId &&
          c.workspaceId === workspaceId &&
          !c.isDeleted,
      ) ?? null
    );
  }
  public async findByIdInWorkspaceWithCredentials(
    workspaceId: string,
    channelId: string,
  ) {
    return this.findByIdInWorkspace(workspaceId, channelId);
  }
  public async findByIdWithCredentials(id: string) {
    return this.findById(id);
  }
  public async findByWorkspaceAndYoutubeId() {
    return null;
  }
  public async listByWorkspace() {
    return [];
  }
  public async upsertConnectedChannel(data: UpsertConnectedChannelRecord) {
    const doc = new ChannelModel({ ...data, isActive: true, isDeleted: false });
    this.channels.push(doc);
    return doc;
  }
  public async updateChannelSettings(
    _w: string,
    _c: string,
    _p: ChannelSettingsPatch,
  ) {
    return null;
  }
  public async updateChannelCredentials() {
    return null;
  }
  public async markChannelAuthError() {
    return null;
  }
  public async updateSyncState(
    _w: string,
    _c: string,
    _p: ChannelSyncStatePatch,
  ) {
    return null;
  }
  public async setDefaultChannel() {
    return null;
  }
  public async softDeleteChannel() {
    return null;
  }
}

class InMemoryVideoRepository implements IVideoRepository {
  public videos: IVideoDocument[] = [];
  public async findByIdInWorkspace(workspaceId: string, videoId: string) {
    return (
      this.videos.find(
        (v) =>
          String(v._id) === videoId &&
          v.workspaceId === workspaceId &&
          !v.isDeleted,
      ) ?? null
    );
  }
  public async findByYouTubeIdInWorkspace() {
    return null;
  }
  public async listByWorkspace(): Promise<PaginatedResult<IVideoDocument>> {
    return { data: [], total: 0, page: 1, limit: 20, totalPages: 1 };
  }
  public async listScheduledByWorkspace(): Promise<PaginatedResult<IVideoDocument>> {
    return { data: [], total: 0, page: 1, limit: 20, totalPages: 1 };
  }
  public async findDueScheduledVideos() {
    return [];
  }
  public async createDraftVideo(data: CreateDraftVideoRecord) {
    const doc = new VideoModel({ ...data, isDeleted: false });
    this.videos.push(doc);
    return doc;
  }
  public async updateUploadSessionState(
    workspaceId: string,
    videoId: string,
    patch: UpdateUploadSessionPatch,
  ) {
    const doc = await this.findByIdInWorkspace(workspaceId, videoId);
    if (!doc) return null;
    if (patch.status !== undefined) doc.status = patch.status;
    return doc;
  }
  public async upsertSyncedVideo(data: UpsertSyncedVideoRecord) {
    const doc = new VideoModel({ ...data, isDeleted: false });
    this.videos.push(doc);
    return doc;
  }
}

class InMemoryWorkspaceRepository implements IWorkspaceRepository {
  public workspaces: IWorkspaceDocument[] = [];
  public async findById(id: string) {
    return this.workspaces.find((w) => String(w._id) === id && !w.isDeleted) ?? null;
  }
  public async findBySlug() {
    return null;
  }
  public async existsBySlug() {
    return false;
  }
  public async findAllForUser() {
    return [];
  }
  public async createWorkspace(data: CreateWorkspaceRecord) {
    const doc = new WorkspaceModel(data);
    this.workspaces.push(doc);
    return doc;
  }
  public async updateWorkspace() {
    return null;
  }
  public async addMember() {
    return null;
  }
  public async updateMemberRole() {
    return null;
  }
  public async removeMember() {
    return null;
  }
  public async softDeleteWorkspace() {
    return false;
  }
}

class InMemoryAuditLogRepository implements IAuditLogRepository {
  public entries: IAuditLogDocument[] = [];
  public async createEntry(data: CreateAuditLogRecord): Promise<IAuditLogDocument> {
    const doc = new AuditLogModel({ ...data, createdAt: new Date() });
    this.entries.push(doc);
    return doc;
  }
  public async findById(): Promise<IAuditLogDocument | null> {
    return null;
  }
  public async findManyByWorkspace(): Promise<AuditLogPage> {
    return { data: [], total: 0, page: 1, limit: 20, totalPages: 0 };
  }
}

describe('Phase 83: Comment Inbox & Moderation Queue API (/api/v1/comments)', () => {
  let app: express.Express;
  let workspaceId: string;
  let otherWorkspaceId: string;
  let channelId: string;
  let videoId: string;
  let auditRepo: InMemoryAuditLogRepository;
  let ownerToken: string;
  let viewerToken: string;
  let foreignToken: string;

  beforeEach(async () => {
    const workspaceRepo = new InMemoryWorkspaceRepository();
    const channelRepo = new InMemoryChannelRepository();
    const videoRepo = new InMemoryVideoRepository();
    const commentRepo = new InMemoryCommentRepository();
    auditRepo = new InMemoryAuditLogRepository();

    const ws = await workspaceRepo.createWorkspace({
      name: 'Comment Studio',
      slug: 'comment-studio',
      ownerId: 'owner-83',
      tier: SubscriptionTier.PRO,
      members: [
        { userId: 'owner-83', role: UserRole.OWNER, joinedAt: new Date() },
        { userId: 'viewer-83', role: UserRole.VIEWER, joinedAt: new Date() },
      ],
      quotaConfig: {
        dailyQuotaLimit: 10000,
        reservedUploadQuota: 6000,
        circuitBreakerPercent: 85,
      },
    });
    workspaceId = String(ws._id);

    const otherWs = await workspaceRepo.createWorkspace({
      name: 'Foreign Studio 83',
      slug: 'foreign-83',
      ownerId: 'foreign-83',
      tier: SubscriptionTier.PRO,
      members: [{ userId: 'foreign-83', role: UserRole.OWNER, joinedAt: new Date() }],
      quotaConfig: {
        dailyQuotaLimit: 10000,
        reservedUploadQuota: 6000,
        circuitBreakerPercent: 85,
      },
    });
    otherWorkspaceId = String(otherWs._id);

    const ch = await channelRepo.upsertConnectedChannel({
      workspaceId,
      youtubeChannelId: 'UC_CMT_83',
      metadata: {
        title: 'Comments Channel',
        description: 'Community Q&A',
        defaultLanguage: 'en',
        subscriberCount: 3000,
        videoCount: 12,
        viewCount: 50000,
      },
      quotaBudget: {
        allocatedDailyUnits: 10000,
        usedTodayUnits: 0,
        lastResetDatePst: '2026-12-07',
      },
      credentials: {
        accessTokenEncrypted: {
          iv: 'iv',
          ciphertext: 'ct',
          tag: 'tag',
          encryptedAt: new Date(),
        },
        refreshTokenEncrypted: {
          iv: 'iv',
          ciphertext: 'ct',
          tag: 'tag',
          encryptedAt: new Date(),
        },
        tokenExpiresAt: new Date(Date.now() + 3600_000),
        scopes: [],
      },
    });
    channelId = String(ch._id);

    const vid = await videoRepo.createDraftVideo({
      workspaceId,
      channelId,
      status: VideoPipelineStatus.PUBLISHED,
      metadata: {
        title: 'Commented Release Video',
        description: 'Desc',
        tags: ['qa'],
        categoryId: '28',
        privacyStatus: PrivacyStatus.PUBLIC,
        playlistIds: [],
      },
    });
    videoId = String(vid._id);

    ownerToken = signAccessToken({
      sub: 'owner-83',
      email: 'owner83@studio.test',
      role: UserRole.OWNER,
    });
    viewerToken = signAccessToken({
      sub: 'viewer-83',
      email: 'viewer83@studio.test',
      role: UserRole.VIEWER,
    });
    foreignToken = signAccessToken({
      sub: 'foreign-83',
      email: 'foreign83@studio.test',
      role: UserRole.OWNER,
    });

    const service = new CommentService({
      commentRepo,
      channelRepo,
      videoRepo,
      audit: new AuditService(auditRepo),
    });
    const controller = new CommentController(service);

    app = express();
    app.use(requestIdMiddleware);
    app.use(express.json());
    app.use(
      '/api/v1/comments',
      createCommentRouter(controller, createRequireWorkspaceMember(workspaceRepo)),
    );
    app.use(errorMiddleware);
  });

  it('ingests, lists with summary counts, moderates (APPROVE/REJECT), publishes replies, and blocks replying to rejected comments', async () => {
    const qRes = await request(app)
      .post('/api/v1/comments')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        channelId,
        videoId,
        youtubeCommentId: 'yt_cmt_q1',
        text: 'How do I configure Redis circuit breaker percentages?',
        author: { displayName: '@reader_one', channelId: 'UC_READER_1' },
        likeCount: 15,
        category: CommentCategory.QUESTION,
        sentimentScore: 0.65,
      });

    expect(qRes.status).toBe(201);
    const questionId = qRes.body.data.comment.id as string;

    const spamRes = await request(app)
      .post('/api/v1/comments')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        channelId,
        videoId,
        youtubeCommentId: 'yt_cmt_spam1',
        text: 'CLICK FREE CRYPTO LINK!!!',
        author: { displayName: '@bot_spam', channelId: 'UC_BOT_1' },
        category: CommentCategory.SPAM,
        sentimentScore: -0.9,
      });
    expect(spamRes.status).toBe(201);
    const spamId = spamRes.body.data.comment.id as string;

    const listRes = await request(app)
      .get('/api/v1/comments')
      .query({ category: CommentCategory.QUESTION })
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId);

    expect(listRes.status).toBe(200);
    expect(listRes.body.data.comments).toHaveLength(1);
    expect(listRes.body.data.summary.total).toBe(2);
    expect(listRes.body.data.summary.byCategory.SPAM).toBe(1);
    expect(listRes.body.data.summary.byStatus.PENDING_APPROVAL).toBe(2);

    // Reject spam comment and block reply on rejected item
    const rejectRes = await request(app)
      .post(`/api/v1/comments/${spamId}/moderate`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({ decision: 'REJECT', note: 'Obvious phishing spam' });
    expect(rejectRes.status).toBe(200);
    expect(rejectRes.body.data.comment.moderationStatus).toBe(
      ModerationStatus.REJECTED,
    );

    const blockedReply = await request(app)
      .post(`/api/v1/comments/${spamId}/reply`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({ replyText: 'Should be blocked', publishNow: false });
    expect(blockedReply.status).toBe(400);
    expect(blockedReply.body.error.message).toMatch(/rejected comment/i);

    // Approve question and publish creator reply
    const approveRes = await request(app)
      .post(`/api/v1/comments/${questionId}/moderate`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({ decision: 'APPROVE' });
    expect(approveRes.status).toBe(200);

    const publishReplyRes = await request(app)
      .post(`/api/v1/comments/${questionId}/reply`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        replyText: 'You can set circuitBreakerPercent per workspace in settings!',
        publishNow: true,
        generatedByAgent: 'reply_draft_agent',
      });

    expect(publishReplyRes.status).toBe(200);
    expect(publishReplyRes.body.data.publishedToYouTube).toBe(true);
    expect(publishReplyRes.body.data.comment.moderationStatus).toBe(
      ModerationStatus.REPLIED,
    );
    expect(auditRepo.entries.length).toBeGreaterThanOrEqual(5);
  });

  it('enforces VIEWER read-only RBAC and tenant isolation', async () => {
    const createRes = await request(app)
      .post('/api/v1/comments')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        channelId,
        youtubeCommentId: 'yt_cmt_rbac',
        text: 'Nice video!',
        author: { displayName: '@fan', channelId: 'UC_FAN' },
      });
    const commentId = createRes.body.data.comment.id as string;

    const viewerRead = await request(app)
      .get('/api/v1/comments')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);
    expect(viewerRead.status).toBe(200);

    const viewerModerate = await request(app)
      .post(`/api/v1/comments/${commentId}/moderate`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({ decision: 'APPROVE' });
    expect(viewerModerate.status).toBe(403);

    const viewerReply = await request(app)
      .post(`/api/v1/comments/${commentId}/reply`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({ replyText: 'Blocked', publishNow: false });
    expect(viewerReply.status).toBe(403);

    const crossTenant = await request(app)
      .post(`/api/v1/comments/${commentId}/moderate`)
      .set('Authorization', `Bearer ${foreignToken}`)
      .set('x-workspace-id', otherWorkspaceId)
      .send({ decision: 'APPROVE' });
    expect(crossTenant.status).toBe(404);
  });
});
