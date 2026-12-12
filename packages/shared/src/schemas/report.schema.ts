import { z } from 'zod';
import { AnalyticsWindowEnum } from './analytics.schema.js';

export const ReportTypeEnum = z.enum([
  'CHANNEL_ANALYTICS',
  'CONTENT_PIPELINE',
  'COMPETITORS',
  'AB_TESTS',
]);

export const ReportFormatEnum = z.enum(['CSV', 'PDF']);

export const GenerateReportRequestSchema = z.object({
  reportType: ReportTypeEnum,
  format: ReportFormatEnum,
  window: AnalyticsWindowEnum.default('28D'),
  channelId: z.string().trim().min(1).optional(),
  title: z.string().trim().min(3).max(160).optional(),
});

export const ListReportsQuerySchema = z.object({
  reportType: ReportTypeEnum.optional(),
  format: ReportFormatEnum.optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const ReportSummaryMetricsSchema = z.object({
  rowCount: z.number().int().nonnegative(),
  totalViews: z.number().int().nonnegative().optional(),
  avgEngagementRatePercent: z.number().min(0).max(100).optional(),
  channelCount: z.number().int().nonnegative().optional(),
  highlights: z.array(z.string()).default([]),
});

export const GeneratedReportRecordSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  createdByUserId: z.string(),
  title: z.string(),
  reportType: ReportTypeEnum,
  format: ReportFormatEnum,
  window: AnalyticsWindowEnum,
  channelId: z.string(),
  filename: z.string(),
  mimeType: z.string(),
  byteSize: z.number().int().nonnegative(),
  summary: ReportSummaryMetricsSchema,
  createdAt: z.string(),
});

export type ReportType = z.infer<typeof ReportTypeEnum>;
export type ReportFormat = z.infer<typeof ReportFormatEnum>;
export type GenerateReportInput = z.infer<typeof GenerateReportRequestSchema>;
export type ListReportsQueryInput = z.infer<typeof ListReportsQuerySchema>;
export type ReportSummaryMetrics = z.infer<typeof ReportSummaryMetricsSchema>;
export type GeneratedReportRecord = z.infer<typeof GeneratedReportRecordSchema>;

export type ReportCellValue = string | number | boolean | null | undefined;

/**
 * Escapes a single CSV cell per RFC 4180 and neutralizes spreadsheet formula injection
 * when a string value begins with '=', '+', '@', tab, or carriage return.
 */
export function escapeCsvCell(value: ReportCellValue): string {
  if (value === null || value === undefined) {
    return '';
  }

  let str = String(value);
  if (
    typeof value === 'string' &&
    /^[=+@\t\r]/.test(str)
  ) {
    str = `'${str}`;
  }

  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }

  return str;
}

/**
 * Builds an RFC 4180 compliant CSV string from tabular headers and rows.
 */
export function formatCsvTable(
  headers: readonly string[],
  rows: readonly (readonly ReportCellValue[])[],
): string {
  const headerLine = headers.map((h) => escapeCsvCell(h)).join(',');
  const dataLines = rows.map((row) =>
    headers.map((_, idx) => escapeCsvCell(row[idx])).join(','),
  );
  return [headerLine, ...dataLines].join('\r\n');
}
