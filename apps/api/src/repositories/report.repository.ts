import {
  type AnalyticsWindow,
  type ListReportsQueryInput,
  type ReportFormat,
  type ReportSummaryMetrics,
  type ReportType,
} from '@yt-studio/shared';
import { BaseRepository, type PaginatedResult } from './base.repository.js';
import { ReportModel, type IReportDocument } from '../models/report.model.js';

export interface CreateReportRecord {
  workspaceId: string;
  createdByUserId: string;
  title: string;
  reportType: ReportType;
  format: ReportFormat;
  window: AnalyticsWindow;
  channelId: string;
  filename: string;
  mimeType: string;
  byteSize: number;
  summary: ReportSummaryMetrics;
  contentBase64: string;
}

export interface IReportRepository {
  createReport(data: CreateReportRecord): Promise<IReportDocument>;
  findByIdInWorkspace(
    workspaceId: string,
    reportId: string,
    includeContent?: boolean,
  ): Promise<IReportDocument | null>;
  listByWorkspace(
    workspaceId: string,
    query: ListReportsQueryInput,
  ): Promise<PaginatedResult<IReportDocument>>;
  softDeleteReport(
    workspaceId: string,
    reportId: string,
  ): Promise<IReportDocument | null>;
}

export class ReportRepository
  extends BaseRepository<IReportDocument>
  implements IReportRepository
{
  constructor() {
    super(ReportModel);
  }

  public async createReport(data: CreateReportRecord): Promise<IReportDocument> {
    return this.create({
      ...data,
      isDeleted: false,
    });
  }

  public async findByIdInWorkspace(
    workspaceId: string,
    reportId: string,
    includeContent = false,
  ): Promise<IReportDocument | null> {
    const query = this.model.findOne({
      _id: reportId,
      workspaceId,
      isDeleted: false,
    });
    if (includeContent) {
      query.select('+contentBase64');
    }
    return query.exec();
  }

  public async listByWorkspace(
    workspaceId: string,
    query: ListReportsQueryInput,
  ): Promise<PaginatedResult<IReportDocument>> {
    const filter: Record<string, unknown> = { workspaceId };
    if (query.reportType) {
      filter['reportType'] = query.reportType;
    }
    if (query.format) {
      filter['format'] = query.format;
    }

    return this.findMany(filter, {
      page: query.page,
      limit: query.limit,
      sort: { createdAt: -1 },
    });
  }

  public async softDeleteReport(
    workspaceId: string,
    reportId: string,
  ): Promise<IReportDocument | null> {
    return this.model
      .findOneAndUpdate(
        { _id: reportId, workspaceId, isDeleted: false },
        { $set: { isDeleted: true, deletedAt: new Date() } },
        { new: true },
      )
      .exec();
  }
}

export const reportRepository = new ReportRepository();
