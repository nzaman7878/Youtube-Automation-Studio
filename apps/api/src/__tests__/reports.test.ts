import { beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import {
  ABTestStatus,
  ABTestType,
  PrivacyStatus,
  SubscriptionTier,
  UserRole,
  VideoPipelineStatus,
  type ListABTestsQueryInput,
  type ListCompetitorsQueryInput,
  type ListReportsQueryInput,
  type ListVideosQueryInput,
} from '@yt-studio/shared';
import { ABTestModel, type IABTestDocument } from '../models/ab-test.model.js';
import { ChannelModel, type IChannelDocument } from '../models/channel.model.js';
import {
  CompetitorModel,
  type ICompetitorDocument,
} from '../models/competitor.model.js';
import { ReportModel, type IReportDocument } from '../models/report.model.js';
import { VideoModel, type IVideoDocument } from '../models/video.model.js';
import { WorkspaceModel, type IWorkspaceDocument } from '../models/workspace.model.js';
import { type IABTestRepository } from '../repositories/ab-test.repository.js';
import { type PaginatedResult } from '../repositories/base.repository.js';
import {
  type IChannelRepository,
  type UpsertConnectedChannelRecord,
} from '../repositories/channel.repository.js';
import { type ICompetitorRepository } from '../repositories/competitor.repository.js';
import {
  type CreateReportRecord,
  type IReportRepository,
} from '../repositories/report.repository.js';
import { type IVideoRepository } from '../repositories/video.repository.js';
import {
  type CreateWorkspaceRecord,
  type IWorkspaceRepository,
} from '../repositories/workspace.repository.js';
import { ReportController } from '../controllers/report.controller.js';
import { errorMiddleware } from '../middlewares/error.middleware.js';
import { requestIdMiddleware } from '../middlewares/request-id.middleware.js';
import { createRequireWorkspaceMember } from '../middlewares/workspace.middleware.js';
import { createReportRouter } from '../routes/report.routes.js';
import { type CreateAuditLogRecord } from '../repositories/audit-log.repository.js';
import { type IAuditService } from '../services/audit.service.js';
import { ReportService } from '../services/report.service.js';
import { signAccessToken } from '../utils/jwt.js';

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
  public async findByIdInWorkspaceWithCredentials() {
    return null;
  }
  public async findByIdWithCredentials() {
    return null;
  }
  public async findByWorkspaceAndYoutubeId() {
    return null;
  }
  public async listByWorkspace(workspaceId: string) {
    return this.channels.filter(
      (c) => c.workspaceId === workspaceId && !c.isDeleted,
    );
  }
  public async upsertConnectedChannel(data: UpsertConnectedChannelRecord) {
    const doc = new ChannelModel({ ...data, isActive: true, isDeleted: false });
    this.channels.push(doc);
    return doc;
  }
  public async updateChannelSettings() {
    return null;
  }
  public async updateChannelCredentials() {
    return null;
  }
  public async markChannelAuthError() {
    return null;
  }
  public async updateSyncState() {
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
  public async findByIdInWorkspace() {
    return null;
  }
  public async findByYouTubeIdInWorkspace() {
    return null;
  }
  public async listByWorkspace(
    workspaceId: string,
    filter: Partial<ListVideosQueryInput> = {},
  ): Promise<PaginatedResult<IVideoDocument>> {
    const filtered = this.videos.filter((v) => {
      if (v.workspaceId !== workspaceId || v.isDeleted) return false;
      if (filter.channelId && v.channelId !== filter.channelId) return false;
      return true;
    });
    return {
      data: filtered,
      total: filtered.length,
      page: 1,
      limit: filter.limit ?? 20,
      totalPages: 1,
    };
  }
  public async listScheduledByWorkspace(): Promise<PaginatedResult<IVideoDocument>> {
    return { data: [], total: 0, page: 1, limit: 20, totalPages: 1 };
  }
  public async findDueScheduledVideos() {
    return [];
  }
  public async createDraftVideo() {
    return null as unknown as IVideoDocument;
  }
  public async updateUploadSessionState() {
    return null;
  }
  public async upsertSyncedVideo() {
    return null as unknown as IVideoDocument;
  }
}

class InMemoryCompetitorRepository implements ICompetitorRepository {
  public competitors: ICompetitorDocument[] = [];
  public async upsertCompetitor() {
    return null as unknown as ICompetitorDocument;
  }
  public async findByIdInWorkspace() {
    return null;
  }
  public async listByWorkspace(
    workspaceId: string,
    query: Partial<ListCompetitorsQueryInput> = {},
  ): Promise<PaginatedResult<ICompetitorDocument>> {
    const filtered = this.competitors.filter((c) => {
      if (c.workspaceId !== workspaceId || c.isDeleted) return false;
      if (query.channelId && c.channelId !== query.channelId) return false;
      return true;
    });
    return {
      data: filtered,
      total: filtered.length,
      page: 1,
      limit: query.limit ?? 20,
      totalPages: 1,
    };
  }
  public async saveCompetitor(doc: ICompetitorDocument) {
    return doc;
  }
  public async softDeleteInWorkspace() {
    return null;
  }
}

class InMemoryABTestRepository implements IABTestRepository {
  public tests: IABTestDocument[] = [];
  public async createTest() {
    return null as unknown as IABTestDocument;
  }
  public async findByIdInWorkspace() {
    return null;
  }
  public async listByWorkspace(
    workspaceId: string,
    query: Partial<ListABTestsQueryInput> = {},
  ): Promise<PaginatedResult<IABTestDocument>> {
    const filtered = this.tests.filter((t) => {
      if (t.workspaceId !== workspaceId || t.isDeleted) return false;
      if (query.channelId && t.channelId !== query.channelId) return false;
      return true;
    });
    return {
      data: filtered,
      total: filtered.length,
      page: 1,
      limit: query.limit ?? 20,
      totalPages: 1,
    };
  }
  public async saveTest(doc: IABTestDocument) {
    return doc;
  }
}

class InMemoryReportRepository implements IReportRepository {
  public reports: IReportDocument[] = [];
  public async createReport(data: CreateReportRecord) {
    const doc = new ReportModel({ ...data, isDeleted: false });
    this.reports.push(doc);
    return doc;
  }
  public async findByIdInWorkspace(workspaceId: string, reportId: string) {
    return (
      this.reports.find(
        (r) =>
          String(r._id) === reportId &&
          r.workspaceId === workspaceId &&
          !r.isDeleted,
      ) ?? null
    );
  }
  public async listByWorkspace(
    workspaceId: string,
    query: ListReportsQueryInput,
  ): Promise<PaginatedResult<IReportDocument>> {
    const filtered = this.reports.filter((r) => {
      if (r.workspaceId !== workspaceId || r.isDeleted) return false;
      if (query.reportType && r.reportType !== query.reportType) return false;
      if (query.format && r.format !== query.format) return false;
      return true;
    });
    return {
      data: filtered.slice().reverse(),
      total: filtered.length,
      page: query.page,
      limit: query.limit,
      totalPages: Math.max(1, Math.ceil(filtered.length / query.limit)),
    };
  }
  public async softDeleteReport(workspaceId: string, reportId: string) {
    const doc = await this.findByIdInWorkspace(workspaceId, reportId);
    if (!doc) return null;
    doc.isDeleted = true;
    doc.deletedAt = new Date();
    return doc;
  }
}

class InMemoryAuditService implements Pick<IAuditService, 'recordSafe'> {
  public logs: CreateAuditLogRecord[] = [];
  public async recordSafe(input: CreateAuditLogRecord) {
    this.logs.push(input);
    return null;
  }
}

describe('Phase 90: Reports export API (/api/v1/reports)', () => {
  let app: express.Express;
  let workspaceId: string;
  let ch1Id: string;
  let adminToken: string;
  let viewerToken: string;
  let foreignToken: string;
  let auditSvc: InMemoryAuditService;

  beforeEach(async () => {
    const workspaceRepo = new InMemoryWorkspaceRepository();
    const channelRepo = new InMemoryChannelRepository();
    const videoRepo = new InMemoryVideoRepository();
    const competitorRepo = new InMemoryCompetitorRepository();
    const abTestRepo = new InMemoryABTestRepository();
    const reportRepo = new InMemoryReportRepository();
    auditSvc = new InMemoryAuditService();

    const ws = await workspaceRepo.createWorkspace({
      name: 'Creator Lab Studio',
      slug: 'creator-lab-90',
      ownerId: 'owner-90',
      tier: SubscriptionTier.PRO,
      members: [
        { userId: 'owner-90', role: UserRole.OWNER, joinedAt: new Date() },
        { userId: 'viewer-90', role: UserRole.VIEWER, joinedAt: new Date() },
      ],
      quotaConfig: {
        dailyQuotaLimit: 10000,
        reservedUploadQuota: 6000,
        circuitBreakerPercent: 85,
      },
    });
    workspaceId = String(ws._id);

    await workspaceRepo.createWorkspace({
      name: 'Foreign Studio 90',
      slug: 'foreign-90',
      ownerId: 'foreign-90',
      tier: SubscriptionTier.PRO,
      members: [{ userId: 'foreign-90', role: UserRole.OWNER, joinedAt: new Date() }],
      quotaConfig: {
        dailyQuotaLimit: 10000,
        reservedUploadQuota: 6000,
        circuitBreakerPercent: 85,
      },
    });

    const ch1 = await channelRepo.upsertConnectedChannel({
      workspaceId,
      youtubeChannelId: 'UC_90_MAIN',
      metadata: {
        title: 'Creator Lab Main',
        description: 'Tech automation',
        defaultLanguage: 'en',
        subscriberCount: 95000,
        videoCount: 24,
        viewCount: 1500000,
      },
      quotaBudget: {
        allocatedDailyUnits: 10000,
        usedTodayUnits: 0,
        lastResetDatePst: '2026-12-12',
      },
      credentials: {
        accessTokenEncrypted: {
          iv: 'iv',
          ciphertext: 'enc',
          tag: 'tag',
          encryptedAt: new Date(),
        },
        refreshTokenEncrypted: {
          iv: 'iv',
          ciphertext: 'enc',
          tag: 'tag',
          encryptedAt: new Date(),
        },
        tokenExpiresAt: new Date(Date.now() + 3_600_000),
        scopes: [],
      },
    });
    ch1Id = String(ch1._id);

    videoRepo.videos.push(
      new VideoModel({
        workspaceId,
        channelId: ch1Id,
        status: VideoPipelineStatus.PUBLISHED,
        metadata: {
          title: '=SUM(A1:A2) Quota Circuit Breaker, "Deep Dive"',
          description: 'Architecture deep dive',
          tags: ['youtube', 'quota'],
          categoryId: '28',
          privacyStatus: PrivacyStatus.PUBLIC,
          playlistIds: [],
        },
        statistics: { viewCount: 184200, likeCount: 9640, commentCount: 642 },
        assets: { durationSeconds: 600 },
        isDeleted: false,
      }),
    );

    competitorRepo.competitors.push(
      new CompetitorModel({
        workspaceId,
        channelId: ch1Id,
        youtubeChannelId: 'UC_COMP_1',
        title: 'AI Automation Weekly',
        handle: '@aiautoweekly',
        status: 'ACTIVE',
        nicheTags: ['automation'],
        subscriberCount: 410000,
        totalViews: 24000000,
        videoCount: 190,
        avgViewsPerVideo: 126000,
        uploadCadencePerWeek: 2.5,
        recentVideos: [],
        lastSyncedAt: new Date('2026-12-10T00:00:00Z'),
        isDeleted: false,
      }),
    );

    abTestRepo.tests.push(
      new ABTestModel({
        workspaceId,
        channelId: ch1Id,
        videoId: String(videoRepo.videos[0]!._id),
        testType: ABTestType.TITLE,
        status: ABTestStatus.RUNNING,
        rotationIntervalHours: 12,
        confidenceThresholdPercent: 95,
        currentVariantIndex: 0,
        variants: [
          {
            id: 'v-a',
            label: 'Variant A',
            title: 'Quota Architecture Guide',
            impressions: 20000,
            clicks: 1100,
            ctrPercent: 5.5,
            watchTimeMinutes: 8400,
            isActive: true,
          },
          {
            id: 'v-b',
            label: 'Variant B',
            title: 'Zero Quota Waste Blueprint',
            impressions: 20000,
            clicks: 1500,
            ctrPercent: 7.5,
            watchTimeMinutes: 11200,
            isActive: false,
          },
        ],
        isDeleted: false,
      }),
    );

    const service = new ReportService({
      workspaceRepo,
      channelRepo,
      videoRepo,
      competitorRepo,
      abTestRepo,
      reportRepo,
      auditSvc,
      nowProvider: () => new Date('2026-12-12T10:00:00Z'),
    });

    const controller = new ReportController(service);
    const guard = createRequireWorkspaceMember(workspaceRepo);

    app = express();
    app.use(requestIdMiddleware);
    app.use(express.json());
    app.use('/api/v1/reports', createReportRouter(controller, guard));
    app.use(errorMiddleware);

    adminToken = signAccessToken({
      sub: 'owner-90',
      email: 'owner90@ytstudio.io',
      role: UserRole.OWNER,
    });
    viewerToken = signAccessToken({
      sub: 'viewer-90',
      email: 'viewer90@ytstudio.io',
      role: UserRole.VIEWER,
    });
    foreignToken = signAccessToken({
      sub: 'foreign-90',
      email: 'foreign90@ytstudio.io',
      role: UserRole.OWNER,
    });
  });

  it('exports RFC 4180 CSV with formula injection neutralization and streams download attachment', async () => {
    const createRes = await request(app)
      .post('/api/v1/reports/export')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        reportType: 'CHANNEL_ANALYTICS',
        format: 'CSV',
        window: '28D',
        channelId: ch1Id,
      });

    expect(createRes.status).toBe(201);
    const reportId = createRes.body.data.report.id as string;
    expect(createRes.body.data.report.filename).toBe(
      'yt-studio-channel-analytics-2026-12-12.csv',
    );
    expect(createRes.body.data.preview.headers).toContain('Video Title');

    const dlRes = await request(app)
      .get(`/api/v1/reports/${reportId}/download`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);

    expect(dlRes.status).toBe(200);
    expect(dlRes.headers['content-type']).toContain('text/csv');
    expect(dlRes.headers['content-disposition']).toContain(
      'attachment; filename="yt-studio-channel-analytics-2026-12-12.csv"',
    );
    expect(dlRes.text).toContain(
      '"\'=SUM(A1:A2) Quota Circuit Breaker, ""Deep Dive"""',
    );
    expect(dlRes.text).toContain('Creator Lab Main,184200,9640,642');

    expect(
      auditSvc.logs.some((l) => l.metadata?.['event'] === 'REPORT_EXPORTED'),
    ).toBe(true);
  });

  it('exports valid PDF reports for AB_TESTS and COMPETITORS and lists filtered history', async () => {
    const abRes = await request(app)
      .post('/api/v1/reports/export')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        reportType: 'AB_TESTS',
        format: 'PDF',
        window: '7D',
      });

    expect(abRes.status).toBe(201);
    const abReportId = abRes.body.data.report.id as string;

    const dlRes = await request(app)
      .get(`/api/v1/reports/${abReportId}/download`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-workspace-id', workspaceId)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });

    expect(dlRes.status).toBe(200);
    expect(dlRes.headers['content-type']).toBe('application/pdf');
    expect(dlRes.headers['content-disposition']).toContain('.pdf"');
    const pdfText = (dlRes.body as Buffer).toString('utf8');
    expect(pdfText.startsWith('%PDF-1.4')).toBe(true);
    expect(pdfText.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(pdfText).toContain('A/B Test Experiments Report');
    expect(pdfText).toContain('Variant B');

    await request(app)
      .post('/api/v1/reports/export')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        reportType: 'COMPETITORS',
        format: 'CSV',
        window: '90D',
      });

    const listRes = await request(app)
      .get('/api/v1/reports?reportType=AB_TESTS&format=PDF')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);

    expect(listRes.status).toBe(200);
    expect(listRes.body.data.reports).toHaveLength(1);
    expect(listRes.body.data.reports[0].reportType).toBe('AB_TESTS');
  });

  it('enforces RBAC on deletion and blocks cross-tenant downloads', async () => {
    const createRes = await request(app)
      .post('/api/v1/reports/export')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        reportType: 'CONTENT_PIPELINE',
        format: 'CSV',
        window: '28D',
      });
    const reportId = createRes.body.data.report.id as string;

    const viewerDelete = await request(app)
      .delete(`/api/v1/reports/${reportId}`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);
    expect(viewerDelete.status).toBe(403);

    const foreignDl = await request(app)
      .get(`/api/v1/reports/${reportId}/download`)
      .set('Authorization', `Bearer ${foreignToken}`)
      .set('x-workspace-id', workspaceId);
    expect(foreignDl.status).toBe(403);

    const adminDelete = await request(app)
      .delete(`/api/v1/reports/${reportId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-workspace-id', workspaceId);
    expect(adminDelete.status).toBe(200);
    expect(adminDelete.body.data.deleted).toBe(true);
  });
});
