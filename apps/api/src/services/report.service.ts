import {
  AuditAction,
  AuditTarget,
  buildPdfReportBytes,
  evaluateABTestSignificance,
  formatCsvTable,
  type GenerateReportInput,
  type ListReportsQueryInput,
  type PdfReportKpi,
  type ReportCellValue,
  type ReportSummaryMetrics,
  type ReportType,
} from '@yt-studio/shared';
import { NotFoundError } from '../errors/app-error.js';
import {
  abTestRepository,
  type IABTestRepository,
} from '../repositories/ab-test.repository.js';
import {
  channelRepository,
  type IChannelRepository,
} from '../repositories/channel.repository.js';
import {
  competitorRepository,
  type ICompetitorRepository,
} from '../repositories/competitor.repository.js';
import {
  reportRepository,
  type IReportRepository,
} from '../repositories/report.repository.js';
import {
  videoRepository,
  type IVideoRepository,
} from '../repositories/video.repository.js';
import {
  workspaceRepository,
  type IWorkspaceRepository,
} from '../repositories/workspace.repository.js';
import { AnalyticsService } from './analytics.service.js';
import { auditService, type IAuditService } from './audit.service.js';
import { type WorkspaceAuditContext } from './workspace.service.js';

export interface BuiltReportPayload {
  title: string;
  subtitle: string;
  kpis: PdfReportKpi[];
  headers: string[];
  rows: ReportCellValue[][];
  summary: ReportSummaryMetrics;
}

export interface GenerateReportResult {
  report: Record<string, unknown>;
  downloadPath: string;
  preview: {
    headers: string[];
    rows: ReportCellValue[][];
  };
}

export interface ListReportsResult {
  reports: Record<string, unknown>[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface DownloadReportResult {
  filename: string;
  mimeType: string;
  buffer: Buffer;
}

const REPORT_TYPE_LABELS: Readonly<Record<ReportType, string>> = {
  CHANNEL_ANALYTICS: 'Channel Analytics Report',
  CONTENT_PIPELINE: 'Content Pipeline Report',
  COMPETITORS: 'Competitor Intelligence Report',
  AB_TESTS: 'A/B Test Experiments Report',
};

function serializeReport(doc: { toJSON?: () => unknown }): Record<string, unknown> {
  const json = (typeof doc.toJSON === 'function' ? doc.toJSON() : doc) as Record<
    string,
    unknown
  >;
  const { contentBase64: _omit, ...rest } = json;
  return rest;
}

function buildSafeFilename(
  reportType: ReportType,
  format: 'CSV' | 'PDF',
  now: Date,
): string {
  const datePart = now.toISOString().slice(0, 10);
  const slug = reportType.toLowerCase().replace(/_/g, '-');
  return `yt-studio-${slug}-${datePart}.${format.toLowerCase()}`;
}

export class ReportService {
  private readonly workspaceRepo: IWorkspaceRepository;
  private readonly channelRepo: IChannelRepository;
  private readonly videoRepo: IVideoRepository;
  private readonly competitorRepo: ICompetitorRepository;
  private readonly abTestRepo: IABTestRepository;
  private readonly reportRepo: IReportRepository;
  private readonly analyticsSvc: Pick<AnalyticsService, 'getChannelOverview'>;
  private readonly auditSvc: Pick<IAuditService, 'recordSafe'>;
  private readonly nowProvider: () => Date;

  constructor(deps?: {
    workspaceRepo?: IWorkspaceRepository;
    channelRepo?: IChannelRepository;
    videoRepo?: IVideoRepository;
    competitorRepo?: ICompetitorRepository;
    abTestRepo?: IABTestRepository;
    reportRepo?: IReportRepository;
    analyticsSvc?: Pick<AnalyticsService, 'getChannelOverview'>;
    auditSvc?: Pick<IAuditService, 'recordSafe'>;
    nowProvider?: () => Date;
  }) {
    this.workspaceRepo = deps?.workspaceRepo ?? workspaceRepository;
    this.channelRepo = deps?.channelRepo ?? channelRepository;
    this.videoRepo = deps?.videoRepo ?? videoRepository;
    this.competitorRepo = deps?.competitorRepo ?? competitorRepository;
    this.abTestRepo = deps?.abTestRepo ?? abTestRepository;
    this.reportRepo = deps?.reportRepo ?? reportRepository;
    this.analyticsSvc =
      deps?.analyticsSvc ??
      new AnalyticsService({
        workspaceRepo: this.workspaceRepo,
        channelRepo: this.channelRepo,
        videoRepo: this.videoRepo,
      });
    this.auditSvc = deps?.auditSvc ?? auditService;
    this.nowProvider = deps?.nowProvider ?? (() => new Date());
  }

  public async listReports(
    workspaceId: string,
    query: ListReportsQueryInput,
  ): Promise<ListReportsResult> {
    const workspace = await this.workspaceRepo.findById(workspaceId);
    if (!workspace) {
      throw new NotFoundError('Workspace not found');
    }

    const page = await this.reportRepo.listByWorkspace(workspaceId, query);
    return {
      reports: page.data.map(serializeReport),
      total: page.total,
      page: page.page,
      limit: page.limit,
      totalPages: page.totalPages,
    };
  }

  public async generateReport(
    workspaceId: string,
    userId: string,
    input: GenerateReportInput,
    auditCtx?: WorkspaceAuditContext,
  ): Promise<GenerateReportResult> {
    const workspace = await this.workspaceRepo.findById(workspaceId);
    if (!workspace) {
      throw new NotFoundError('Workspace not found');
    }

    const channels = await this.channelRepo.listByWorkspace(workspaceId);
    const activeChannels = channels.filter((c) => !c.isDeleted && c.isActive);
    const scopedChannelId =
      input.channelId && input.channelId !== 'ALL' ? input.channelId : 'ALL';

    if (scopedChannelId !== 'ALL') {
      const exists = activeChannels.some((c) => String(c._id) === scopedChannelId);
      if (!exists) {
        throw new NotFoundError('Channel not found in workspace');
      }
    }

    const channelTitleById = new Map<string, string>(
      activeChannels.map((c) => [String(c._id), c.metadata.title]),
    );
    const channelScopeLabel =
      scopedChannelId === 'ALL'
        ? `All Channels (${activeChannels.length})`
        : channelTitleById.get(scopedChannelId) ?? scopedChannelId;

    const now = this.nowProvider();
    const payload = await this.buildReportDataset({
      workspaceId,
      workspaceName: workspace.name,
      channelCount:
        scopedChannelId === 'ALL' ? activeChannels.length : Math.min(1, activeChannels.length),
      channelScopeLabel,
      scopedChannelId,
      channelTitleById,
      input,
    });

    const title =
      input.title?.trim() ||
      `${REPORT_TYPE_LABELS[input.reportType]} (${input.window})`;
    const filename = buildSafeFilename(input.reportType, input.format, now);

    let buffer: Buffer;
    let mimeType: string;

    if (input.format === 'CSV') {
      const csvText = formatCsvTable(payload.headers, payload.rows);
      buffer = Buffer.from(csvText, 'utf8');
      mimeType = 'text/csv; charset=utf-8';
    } else {
      const pdfBytes = buildPdfReportBytes({
        title,
        subtitle: payload.subtitle,
        generatedAt: now.toISOString(),
        kpis: payload.kpis,
        headers: payload.headers,
        rows: payload.rows,
      });
      buffer = Buffer.from(pdfBytes);
      mimeType = 'application/pdf';
    }

    const created = await this.reportRepo.createReport({
      workspaceId,
      createdByUserId: userId,
      title,
      reportType: input.reportType,
      format: input.format,
      window: input.window,
      channelId: scopedChannelId,
      filename,
      mimeType,
      byteSize: buffer.length,
      summary: payload.summary,
      contentBase64: buffer.toString('base64'),
    });

    const reportId = String(created._id);
    await this.auditSvc.recordSafe({
      workspaceId,
      userId,
      action: AuditAction.CREATE,
      targetType: AuditTarget.WORKSPACE,
      targetId: reportId,
      ipAddress: auditCtx?.ipAddress,
      userAgent: auditCtx?.userAgent,
      newState: {
        reportType: input.reportType,
        format: input.format,
        filename,
        rowCount: payload.summary.rowCount,
      },
      metadata: {
        event: 'REPORT_EXPORTED',
        reportType: input.reportType,
        format: input.format,
        channelId: scopedChannelId,
        window: input.window,
      },
    });

    return {
      report: serializeReport(created),
      downloadPath: `/api/v1/reports/${reportId}/download`,
      preview: {
        headers: payload.headers,
        rows: payload.rows.slice(0, 10),
      },
    };
  }

  public async downloadReport(
    workspaceId: string,
    reportId: string,
  ): Promise<DownloadReportResult> {
    const doc = await this.reportRepo.findByIdInWorkspace(
      workspaceId,
      reportId,
      true,
    );
    if (!doc) {
      throw new NotFoundError('Report not found in workspace');
    }

    return {
      filename: doc.filename,
      mimeType: doc.mimeType,
      buffer: Buffer.from(doc.contentBase64, 'base64'),
    };
  }

  public async deleteReport(
    workspaceId: string,
    reportId: string,
    userId?: string,
    auditCtx?: WorkspaceAuditContext,
  ): Promise<{ deleted: true; reportId: string }> {
    const deleted = await this.reportRepo.softDeleteReport(workspaceId, reportId);
    if (!deleted) {
      throw new NotFoundError('Report not found in workspace');
    }

    await this.auditSvc.recordSafe({
      workspaceId,
      userId,
      action: AuditAction.DELETE,
      targetType: AuditTarget.WORKSPACE,
      targetId: reportId,
      ipAddress: auditCtx?.ipAddress,
      userAgent: auditCtx?.userAgent,
      metadata: {
        event: 'REPORT_DELETED',
        filename: deleted.filename,
      },
    });

    return { deleted: true, reportId };
  }

  private async buildReportDataset(params: {
    workspaceId: string;
    workspaceName: string;
    channelCount: number;
    channelScopeLabel: string;
    scopedChannelId: string;
    channelTitleById: Map<string, string>;
    input: GenerateReportInput;
  }): Promise<BuiltReportPayload> {
    const {
      workspaceId,
      workspaceName,
      channelCount,
      channelScopeLabel,
      scopedChannelId,
      channelTitleById,
      input,
    } = params;

    const subtitle = `Workspace: ${workspaceName} | Scope: ${channelScopeLabel} | Window: ${input.window}`;

    if (input.reportType === 'CHANNEL_ANALYTICS') {
      const overview = await this.analyticsSvc.getChannelOverview(workspaceId, {
        window: input.window,
        ...(scopedChannelId !== 'ALL' ? { channelId: scopedChannelId } : {}),
      });

      const headers = [
        'Video Title',
        'Channel',
        'Views',
        'Likes',
        'Comments',
        'Watch Time (hrs)',
        'Engagement (%)',
      ];
      const rows: ReportCellValue[][] = overview.topVideos.map((v) => [
        v.title,
        channelTitleById.get(v.channelId) ?? v.channelId,
        v.views,
        v.likes,
        v.comments,
        v.estimatedWatchTimeHours,
        v.engagementRatePercent,
      ]);

      return {
        title: `${REPORT_TYPE_LABELS.CHANNEL_ANALYTICS} (${input.window})`,
        subtitle,
        kpis: [
          {
            label: 'Total Views',
            value: overview.kpis.totalViews.toLocaleString('en-US'),
          },
          {
            label: 'Watch Time (hrs)',
            value: overview.kpis.estimatedWatchTimeHours.toLocaleString('en-US'),
          },
          {
            label: 'Engagement Rate',
            value: `${overview.kpis.avgEngagementRatePercent.toFixed(2)}%`,
          },
          { label: 'CTR', value: `${overview.kpis.ctrPercent.toFixed(1)}%` },
        ],
        headers,
        rows,
        summary: {
          rowCount: rows.length,
          totalViews: overview.kpis.totalViews,
          avgEngagementRatePercent: overview.kpis.avgEngagementRatePercent,
          channelCount,
          highlights: [
            `Window ${overview.dateRange.startDate} to ${overview.dateRange.endDate}`,
            `${rows.length} top video rows included`,
          ],
        },
      };
    }

    if (input.reportType === 'CONTENT_PIPELINE') {
      const page = await this.videoRepo.listByWorkspace(workspaceId, {
        ...(scopedChannelId !== 'ALL' ? { channelId: scopedChannelId } : {}),
        page: 1,
        limit: 100,
      });

      const headers = [
        'Title',
        'Channel',
        'Stage',
        'Privacy',
        'Scheduled At',
        'Views',
        'Likes',
      ];
      const rows: ReportCellValue[][] = page.data.map((v) => [
        v.metadata.title,
        channelTitleById.get(v.channelId) ?? v.channelId,
        v.status,
        v.metadata.privacyStatus,
        v.metadata.scheduledPublishTime
          ? new Date(v.metadata.scheduledPublishTime).toISOString().slice(0, 10)
          : '-',
        v.statistics?.viewCount ?? 0,
        v.statistics?.likeCount ?? 0,
      ]);

      const totalViews = page.data.reduce(
        (sum, v) => sum + (v.statistics?.viewCount ?? 0),
        0,
      );

      return {
        title: `${REPORT_TYPE_LABELS.CONTENT_PIPELINE} (${input.window})`,
        subtitle,
        kpis: [
          { label: 'Pipeline Videos', value: String(rows.length) },
          { label: 'Cumulative Views', value: totalViews.toLocaleString('en-US') },
        ],
        headers,
        rows,
        summary: {
          rowCount: rows.length,
          totalViews,
          channelCount,
          highlights: [`${rows.length} pipeline items exported`],
        },
      };
    }

    if (input.reportType === 'COMPETITORS') {
      const page = await this.competitorRepo.listByWorkspace(workspaceId, {
        ...(scopedChannelId !== 'ALL' ? { channelId: scopedChannelId } : {}),
        page: 1,
        limit: 100,
      });

      const headers = [
        'Competitor',
        'Handle',
        'Status',
        'Subscribers',
        'Total Views',
        'Uploads/Wk',
        'Avg Views/Video',
      ];
      const rows: ReportCellValue[][] = page.data.map((c) => [
        c.title,
        c.handle ?? c.youtubeChannelId,
        c.status,
        c.subscriberCount,
        c.totalViews,
        c.uploadCadencePerWeek,
        c.avgViewsPerVideo,
      ]);

      return {
        title: `${REPORT_TYPE_LABELS.COMPETITORS} (${input.window})`,
        subtitle,
        kpis: [
          { label: 'Tracked Competitors', value: String(rows.length) },
        ],
        headers,
        rows,
        summary: {
          rowCount: rows.length,
          channelCount,
          highlights: [`${rows.length} tracked competitor channels`],
        },
      };
    }

    // AB_TESTS
    const page = await this.abTestRepo.listByWorkspace(workspaceId, {
      ...(scopedChannelId !== 'ALL' ? { channelId: scopedChannelId } : {}),
      page: 1,
      limit: 100,
    });

    const headers = [
      'Test ID',
      'Video ID',
      'Type',
      'Status',
      'Variant Lead',
      'Total Impressions',
      'Confidence (%)',
      'Winner',
    ];
    const rows: ReportCellValue[][] = page.data.map((test) => {
      const variants = test.variants ?? [];
      const totalImpressions = variants.reduce((sum, v) => sum + (v.impressions ?? 0), 0);
      const significance = evaluateABTestSignificance(
        variants,
        test.confidenceThresholdPercent,
      );
      const leadVariant = [...variants].sort((a, b) => b.ctrPercent - a.ctrPercent)[0];
      return [
        String(test._id),
        test.videoId,
        test.testType,
        test.status,
        leadVariant ? `${leadVariant.label} (${leadVariant.ctrPercent.toFixed(2)}% CTR)` : '-',
        totalImpressions,
        significance.confidencePercent,
        test.winnerVariantId ?? (significance.leadingVariantId ?? '-'),
      ];
    });

    return {
      title: `${REPORT_TYPE_LABELS.AB_TESTS} (${input.window})`,
      subtitle,
      kpis: [{ label: 'Total Experiments', value: String(rows.length) }],
      headers,
      rows,
      summary: {
        rowCount: rows.length,
        channelCount,
        highlights: [`${rows.length} A/B experiments summarized`],
      },
    };
  }
}

export const reportService = new ReportService();
