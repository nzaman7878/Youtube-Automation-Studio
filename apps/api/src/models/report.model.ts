import mongoose, { Schema, type Document } from 'mongoose';
import {
  AnalyticsWindowEnum,
  ReportFormatEnum,
  ReportTypeEnum,
  type AnalyticsWindow,
  type ReportFormat,
  type ReportSummaryMetrics,
  type ReportType,
} from '@yt-studio/shared';
import { toJSONPlugin } from '../database/plugins/toJSON.plugin.js';
import {
  softDeletePlugin,
  type SoftDeleteDocument,
} from '../database/plugins/soft-delete.plugin.js';

export interface IReportDocument extends Document, SoftDeleteDocument {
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
  createdAt: Date;
  updatedAt: Date;
}

const ReportSummarySchema = new Schema<ReportSummaryMetrics>(
  {
    rowCount: { type: Number, required: true, min: 0 },
    totalViews: { type: Number, required: false, min: 0 },
    avgEngagementRatePercent: { type: Number, required: false, min: 0, max: 100 },
    channelCount: { type: Number, required: false, min: 0 },
    highlights: { type: [String], default: [] },
  },
  { _id: false },
);

const ReportMongooseSchema = new Schema<IReportDocument>(
  {
    workspaceId: { type: String, required: true, index: true },
    createdByUserId: { type: String, required: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    reportType: {
      type: String,
      enum: ReportTypeEnum.options,
      required: true,
    },
    format: {
      type: String,
      enum: ReportFormatEnum.options,
      required: true,
    },
    window: {
      type: String,
      enum: AnalyticsWindowEnum.options,
      default: '28D',
    },
    channelId: { type: String, required: true, default: 'ALL' },
    filename: { type: String, required: true, trim: true },
    mimeType: { type: String, required: true },
    byteSize: { type: Number, required: true, min: 0 },
    summary: { type: ReportSummarySchema, required: true },
    contentBase64: { type: String, required: true, select: false },
  },
  {
    timestamps: true,
    collection: 'reports',
  },
);

ReportMongooseSchema.plugin(toJSONPlugin);
ReportMongooseSchema.plugin(softDeletePlugin);
ReportMongooseSchema.index({ workspaceId: 1, reportType: 1, createdAt: -1 });

export const ReportModel =
  (mongoose.models['Report'] as mongoose.Model<IReportDocument> | undefined) ??
  mongoose.model<IReportDocument>('Report', ReportMongooseSchema);
