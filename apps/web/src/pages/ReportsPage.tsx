import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  buildPdfReportBytes,
  formatCsvTable,
  type AnalyticsWindow,
  type ReportCellValue,
  type ReportFormat,
  type ReportType,
} from '@yt-studio/shared';
import {
  BarChart3,
  Download,
  FileDown,
  FileSpreadsheet,
  FileText,
  Filter,
  Trash2,
} from 'lucide-react';
import { TopNav } from '../components/layout/TopNav';
import {
  StudioEmptyState,
  StudioFeedbackBanner,
  StudioTableSkeleton,
} from '../components/ui';
import { useChannelStore } from '../stores/channel.store';
import { DEFAULT_ANALYTICS_VIDEOS } from './ChannelAnalyticsPage';

export interface ReportHistoryEntry {
  id: string;
  title: string;
  reportType: ReportType;
  format: ReportFormat;
  window: AnalyticsWindow;
  channelId: string;
  channelLabel: string;
  filename: string;
  mimeType: string;
  byteSize: number;
  rowCount: number;
  createdAt: string;
  payloadBytes: Uint8Array;
}

export interface ReportExportPayload {
  title: string;
  reportType: ReportType;
  format: ReportFormat;
  window: AnalyticsWindow;
  channelId: string;
  filename: string;
  mimeType: string;
  byteSize: number;
  rowCount: number;
  payloadBytes: Uint8Array;
}

export interface ReportsPageProps {
  initialHistory?: readonly ReportHistoryEntry[];
  isLoading?: boolean;
  onExportReport?: (payload: ReportExportPayload) => Promise<void> | void;
  onDeleteReport?: (reportId: string) => Promise<void> | void;
}

interface ReportDataset {
  label: string;
  headers: string[];
  rows: ReportCellValue[][];
  kpis: { label: string; value: string }[];
}

const REPORT_TYPE_OPTIONS: {
  value: ReportType;
  label: string;
  description: string;
}[] = [
  {
    value: 'CHANNEL_ANALYTICS',
    label: 'Channel Analytics',
    description: 'Views, watch-time hours, engagement rate, and top video breakdown',
  },
  {
    value: 'CONTENT_PIPELINE',
    label: 'Content Pipeline',
    description: 'Production stage status, scheduled dates, and video telemetry',
  },
  {
    value: 'COMPETITORS',
    label: 'Competitor Intelligence',
    description: 'Tracked competitor channels, upload cadence, and average views',
  },
  {
    value: 'AB_TESTS',
    label: 'A/B Test Experiments',
    description: 'Title/thumbnail experiment variants, CTR lift, and winning variant',
  },
];

const REPORT_TYPE_LABELS: Readonly<Record<ReportType, string>> = {
  CHANNEL_ANALYTICS: 'Channel Analytics',
  CONTENT_PIPELINE: 'Content Pipeline',
  COMPETITORS: 'Competitor Intelligence',
  AB_TESTS: 'A/B Test Experiments',
};

const WINDOW_FACTORS: Readonly<Record<AnalyticsWindow, number>> = {
  '7D': 0.28,
  '28D': 1.0,
  '90D': 2.6,
};

const PIPELINE_ROWS = [
  {
    channelId: 'ch-demo-1',
    title: 'YouTube Quota Circuit Breaker Architecture',
    stage: 'PUBLISHED',
    privacy: 'PUBLIC',
    scheduledAt: '2026-12-01',
    views: 184200,
    likes: 9640,
  },
  {
    channelId: 'ch-demo-1',
    title: 'Resumable Chunked Upload Guide 2026',
    stage: 'SCHEDULED',
    privacy: 'PUBLIC',
    scheduledAt: '2026-12-16',
    views: 96400,
    likes: 4810,
  },
  {
    channelId: 'ch-demo-2',
    title: '60s n8n HMAC Webhook Signing Tip',
    stage: 'SEO_REVIEW',
    privacy: 'UNLISTED',
    scheduledAt: '2026-12-18',
    views: 312000,
    likes: 18250,
  },
];

const COMPETITOR_ROWS = [
  {
    channelId: 'ch-demo-1',
    competitor: 'AI Automation Weekly',
    handle: '@aiautoweekly',
    status: 'ACTIVE',
    subscribers: 410000,
    totalViews: 24000000,
    cadence: 2.5,
  },
  {
    channelId: 'ch-demo-2',
    competitor: 'Shorts Growth Lab',
    handle: '@shortsgrowthlab',
    status: 'ACTIVE',
    subscribers: 185000,
    totalViews: 19400000,
    cadence: 5.0,
  },
];

const AB_TEST_ROWS = [
  {
    channelId: 'ch-demo-1',
    videoTitle: 'YouTube Quota Circuit Breaker Architecture',
    testType: 'TITLE',
    status: 'CONCLUDED',
    leader: 'Variant B (6.84% CTR)',
    impressions: 42000,
    confidence: '97.4%',
  },
  {
    channelId: 'ch-demo-2',
    videoTitle: '60s n8n HMAC Webhook Signing Tip',
    testType: 'THUMBNAIL',
    status: 'RUNNING',
    leader: 'Variant A (7.12% CTR)',
    impressions: 28500,
    confidence: '89.2%',
  },
];

export function triggerBrowserBlobDownload(
  bytes: Uint8Array,
  filename: string,
  mimeType: string,
): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return;
  }

  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], { type: mimeType });
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  if (typeof URL.revokeObjectURL === 'function') {
    URL.revokeObjectURL(objectUrl);
  }
}

export const ReportsPage: React.FC<ReportsPageProps> = ({
  initialHistory,
  isLoading = false,
  onExportReport,
  onDeleteReport,
}) => {
  const { channels, selectedChannelId } = useChannelStore();
  const [reportType, setReportType] = useState<ReportType>('CHANNEL_ANALYTICS');
  const [format, setFormat] = useState<ReportFormat>('CSV');
  const [windowRange, setWindowRange] = useState<AnalyticsWindow>('28D');
  const [customTitle, setCustomTitle] = useState('');
  const [historyTypeFilter, setHistoryTypeFilter] = useState<ReportType | 'ALL'>('ALL');
  const [historyFormatFilter, setHistoryFormatFilter] = useState<ReportFormat | 'ALL'>('ALL');
  const [isExporting, setIsExporting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const selectedChannelLabel = useMemo(() => {
    if (!selectedChannelId || selectedChannelId === 'ALL') {
      return 'All Connected Channels';
    }
    return channels.find((c) => c.id === selectedChannelId)?.title ?? selectedChannelId;
  }, [channels, selectedChannelId]);

  const dataset = useMemo<ReportDataset>(() => {
    const scopeFilter = (channelId: string) =>
      !selectedChannelId || selectedChannelId === 'ALL' || channelId === selectedChannelId;

    if (reportType === 'CHANNEL_ANALYTICS') {
      const factor = WINDOW_FACTORS[windowRange];
      const scoped = DEFAULT_ANALYTICS_VIDEOS.filter((v) => scopeFilter(v.channelId));
      const totalViews = scoped.reduce((sum, v) => sum + Math.round(v.views * factor), 0);
      const totalHours = scoped.reduce(
        (sum, v) => sum + Number((v.estimatedWatchTimeHours * factor).toFixed(1)),
        0,
      );
      const avgEng =
        scoped.length > 0
          ? scoped.reduce((sum, v) => sum + v.engagementRatePercent, 0) / scoped.length
          : 0;

      return {
        label: `Channel Analytics (${windowRange})`,
        headers: [
          'Video Title',
          'Channel',
          'Views',
          'Likes',
          'Comments',
          'Watch Time (hrs)',
          'Engagement (%)',
        ],
        rows: scoped.map((v) => [
          v.title,
          v.channelTitle ?? v.channelId,
          Math.round(v.views * factor),
          Math.round(v.likes * factor),
          Math.round(v.comments * factor),
          Number((v.estimatedWatchTimeHours * factor).toFixed(1)),
          v.engagementRatePercent,
        ]),
        kpis: [
          { label: 'Total Views', value: totalViews.toLocaleString('en-US') },
          { label: 'Watch Time (hrs)', value: totalHours.toLocaleString('en-US') },
          { label: 'Avg Engagement', value: `${avgEng.toFixed(2)}%` },
        ],
      };
    }

    if (reportType === 'CONTENT_PIPELINE') {
      const scoped = PIPELINE_ROWS.filter((r) => scopeFilter(r.channelId));
      return {
        label: `Content Pipeline (${windowRange})`,
        headers: ['Title', 'Channel', 'Stage', 'Privacy', 'Scheduled', 'Views', 'Likes'],
        rows: scoped.map((r) => [
          r.title,
          channels.find((c) => c.id === r.channelId)?.title ?? r.channelId,
          r.stage,
          r.privacy,
          r.scheduledAt,
          r.views,
          r.likes,
        ]),
        kpis: [
          { label: 'Pipeline Videos', value: String(scoped.length) },
        ],
      };
    }

    if (reportType === 'COMPETITORS') {
      const scoped = COMPETITOR_ROWS.filter((r) => scopeFilter(r.channelId));
      return {
        label: `Competitor Intelligence (${windowRange})`,
        headers: [
          'Competitor',
          'Handle',
          'Status',
          'Subscribers',
          'Total Views',
          'Uploads/Wk',
        ],
        rows: scoped.map((r) => [
          r.competitor,
          r.handle,
          r.status,
          r.subscribers,
          r.totalViews,
          r.cadence,
        ]),
        kpis: [{ label: 'Tracked Competitors', value: String(scoped.length) }],
      };
    }

    const scoped = AB_TEST_ROWS.filter((r) => scopeFilter(r.channelId));
    return {
      label: `A/B Test Experiments (${windowRange})`,
      headers: [
        'Video',
        'Test Type',
        'Status',
        'Leading Variant',
        'Impressions',
        'Confidence',
      ],
      rows: scoped.map((r) => [
        r.videoTitle,
        r.testType,
        r.status,
        r.leader,
        r.impressions,
        r.confidence,
      ]),
      kpis: [{ label: 'Experiments', value: String(scoped.length) }],
    };
  }, [reportType, windowRange, selectedChannelId, channels]);

  const defaultHistory = useMemo<ReportHistoryEntry[]>(() => {
    if (initialHistory) return [...initialHistory];
    const seedCsv = formatCsvTable(
      ['Video Title', 'Channel', 'Views', 'Engagement (%)'],
      DEFAULT_ANALYTICS_VIDEOS.map((v) => [
        v.title,
        v.channelTitle ?? v.channelId,
        v.views,
        v.engagementRatePercent,
      ]),
    );
    const seedBytes = new TextEncoder().encode(seedCsv);
    return [
      {
        id: 'rep-seed-1',
        title: 'Channel Analytics (28D)',
        reportType: 'CHANNEL_ANALYTICS',
        format: 'CSV',
        window: '28D',
        channelId: 'ALL',
        channelLabel: 'All Connected Channels',
        filename: 'yt-studio-channel-analytics-2026-12-12.csv',
        mimeType: 'text/csv; charset=utf-8',
        byteSize: seedBytes.length,
        rowCount: DEFAULT_ANALYTICS_VIDEOS.length,
        createdAt: '2026-12-12T09:30:00.000Z',
        payloadBytes: seedBytes,
      },
    ];
  }, [initialHistory]);

  const [history, setHistory] = useState<ReportHistoryEntry[]>(defaultHistory);

  const filteredHistory = useMemo(() => {
    return history.filter((item) => {
      if (historyTypeFilter !== 'ALL' && item.reportType !== historyTypeFilter) {
        return false;
      }
      if (historyFormatFilter !== 'ALL' && item.format !== historyFormatFilter) {
        return false;
      }
      return true;
    });
  }, [history, historyTypeFilter, historyFormatFilter]);

  const handleGenerateExport = async () => {
    setIsExporting(true);
    try {
      const effectiveTitle = customTitle.trim() || dataset.label;
      const slug = reportType.toLowerCase().replace(/_/g, '-');
      const dateStr = '2026-12-12';
      const filename = `yt-studio-${slug}-${dateStr}.${format.toLowerCase()}`;

      let payloadBytes: Uint8Array;
      let mimeType: string;

      if (format === 'CSV') {
        const csvString = formatCsvTable(dataset.headers, dataset.rows);
        payloadBytes = new TextEncoder().encode(csvString);
        mimeType = 'text/csv; charset=utf-8';
      } else {
        payloadBytes = buildPdfReportBytes({
          title: effectiveTitle,
          subtitle: `Scope: ${selectedChannelLabel} | Window: ${windowRange}`,
          generatedAt: new Date().toISOString(),
          kpis: dataset.kpis,
          headers: dataset.headers,
          rows: dataset.rows,
        });
        mimeType = 'application/pdf';
      }

      const exportPayload: ReportExportPayload = {
        title: effectiveTitle,
        reportType,
        format,
        window: windowRange,
        channelId: selectedChannelId || 'ALL',
        filename,
        mimeType,
        byteSize: payloadBytes.length,
        rowCount: dataset.rows.length,
        payloadBytes,
      };

      await onExportReport?.(exportPayload);
      triggerBrowserBlobDownload(payloadBytes, filename, mimeType);

      const entry: ReportHistoryEntry = {
        id: `rep-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title: effectiveTitle,
        reportType,
        format,
        window: windowRange,
        channelId: selectedChannelId || 'ALL',
        channelLabel: selectedChannelLabel,
        filename,
        mimeType,
        byteSize: payloadBytes.length,
        rowCount: dataset.rows.length,
        createdAt: new Date().toISOString(),
        payloadBytes,
      };

      setHistory((prev) => [entry, ...prev]);
      setStatusMessage(
        `Exported ${format} report "${filename}" (${dataset.rows.length} rows, ${payloadBytes.length} bytes).`,
      );
    } finally {
      setIsExporting(false);
    }
  };

  const handleDownloadExisting = (entry: ReportHistoryEntry) => {
    triggerBrowserBlobDownload(entry.payloadBytes, entry.filename, entry.mimeType);
    setStatusMessage(`Downloaded "${entry.filename}".`);
  };

  const handleDeleteEntry = async (reportId: string) => {
    await onDeleteReport?.(reportId);
    setHistory((prev) => prev.filter((item) => item.id !== reportId));
    setStatusMessage('Removed report from export history.');
  };

  return (
    <div className="min-h-screen bg-studio-bg-primary text-studio-text-primary">
      <TopNav />

      <main id="main-content" tabIndex={-1} className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center space-x-2 text-xs font-mono uppercase tracking-wider text-studio-accent-cyan">
              <FileDown className="w-4 h-4" />
              <span>Workspace Reporting &amp; Exports</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">
              Reports Export Center
            </h1>
            <p className="text-sm text-studio-text-secondary">
              Generate audit-ready CSV spreadsheets and formatted PDF reports across analytics, content pipeline, competitors, and A/B experiments.
            </p>
          </div>

          <Link
            to="/analytics"
            className="inline-flex items-center space-x-2 px-3 py-2 rounded-lg bg-studio-surface-1 border border-studio-border-subtle hover:border-studio-border-medium text-xs font-medium text-studio-text-secondary hover:text-studio-text-primary transition-colors self-start"
          >
            <BarChart3 className="w-4 h-4 text-studio-accent-emerald" />
            <span>Back to Analytics</span>
          </Link>
        </div>

        {statusMessage && (
          <StudioFeedbackBanner
            tone="success"
            ariaLabel="Export status"
            message={statusMessage}
            onDismiss={() => setStatusMessage(null)}
          />
        )}

        {/* Report Builder */}
        <section
          aria-label="Report Export Builder"
          className="glass-panel rounded-xl p-6 space-y-5 border border-studio-border-subtle"
        >
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <h2 className="text-base font-semibold">Configure Report</h2>
            <span className="text-xs font-mono text-studio-text-muted">
              Channel Scope: {selectedChannelLabel}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label
                htmlFor="report-type-select"
                className="block text-xs font-mono uppercase text-studio-text-muted mb-1.5"
              >
                Report Dataset
              </label>
              <select
                id="report-type-select"
                aria-label="Report Dataset"
                value={reportType}
                onChange={(e) => setReportType(e.target.value as ReportType)}
                className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary"
              >
                {REPORT_TYPE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <span className="block text-xs font-mono uppercase text-studio-text-muted mb-1.5">
                Export Format
              </span>
              <div
                role="group"
                aria-label="Export Format"
                className="grid grid-cols-2 gap-2"
              >
                {(['CSV', 'PDF'] as const).map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    aria-pressed={format === fmt}
                    onClick={() => setFormat(fmt)}
                    className={`flex items-center justify-center space-x-1.5 px-3 py-2 rounded-lg text-xs font-semibold border transition-colors ${
                      format === fmt
                        ? 'bg-studio-accent-cyan/15 text-studio-accent-cyan border-studio-accent-cyan/50'
                        : 'bg-studio-surface-2 text-studio-text-secondary border-studio-border-medium hover:text-studio-text-primary'
                    }`}
                  >
                    {fmt === 'CSV' ? (
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                    ) : (
                      <FileText className="w-3.5 h-3.5" />
                    )}
                    <span>{fmt}</span>
                  </button>
                ))}
              </div>
            </div>

            <div>
              <span className="block text-xs font-mono uppercase text-studio-text-muted mb-1.5">
                Time Window
              </span>
              <div
                role="group"
                aria-label="Report time window"
                className="inline-flex w-full rounded-lg bg-studio-surface-2 border border-studio-border-medium p-0.5"
              >
                {(['7D', '28D', '90D'] as const).map((w) => (
                  <button
                    key={w}
                    type="button"
                    aria-pressed={windowRange === w}
                    onClick={() => setWindowRange(w)}
                    className={`flex-1 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                      windowRange === w
                        ? 'bg-studio-accent-cyan/15 text-studio-accent-cyan'
                        : 'text-studio-text-secondary hover:text-studio-text-primary'
                    }`}
                  >
                    {w}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label
                htmlFor="report-title-input"
                className="block text-xs font-mono uppercase text-studio-text-muted mb-1.5"
              >
                Custom Title (Optional)
              </label>
              <input
                id="report-title-input"
                type="text"
                value={customTitle}
                onChange={(e) => setCustomTitle(e.target.value)}
                placeholder={dataset.label}
                className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary placeholder:text-studio-text-muted"
              />
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-2 border-t border-studio-border-subtle">
            <p className="text-xs text-studio-text-secondary">
              {REPORT_TYPE_OPTIONS.find((o) => o.value === reportType)?.description}
            </p>
            <button
              type="button"
              disabled={isExporting}
              onClick={() => void handleGenerateExport()}
              className="inline-flex items-center justify-center space-x-2 px-4 py-2 rounded-lg bg-studio-accent-cyan text-studio-bg-primary text-xs font-semibold hover:opacity-90 disabled:opacity-50"
            >
              <Download className="w-4 h-4" />
              <span>{isExporting ? 'Generating...' : `Export ${format}`}</span>
            </button>
          </div>
        </section>

        {/* Live Data Preview */}
        <section
          aria-label="Report Data Preview"
          className="glass-panel rounded-xl p-6 space-y-4 border border-studio-border-subtle"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-semibold">
              Live Data Preview ({dataset.rows.length} rows)
            </h2>
            <div className="flex flex-wrap items-center gap-3">
              {dataset.kpis.map((kpi) => (
                <span
                  key={kpi.label}
                  className="px-2.5 py-1 rounded-md bg-studio-surface-2 border border-studio-border-subtle text-xs font-mono"
                >
                  {kpi.label}:{' '}
                  <strong className="text-studio-accent-cyan">{kpi.value}</strong>
                </span>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-studio-border-subtle text-xs font-mono uppercase text-studio-text-muted">
                  {dataset.headers.map((header) => (
                    <th key={header} className="py-2 pr-4">
                      {header}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-studio-border-subtle">
                {dataset.rows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={dataset.headers.length}
                      className="py-6 text-center text-xs text-studio-text-muted"
                    >
                      No records match the current channel filter.
                    </td>
                  </tr>
                ) : (
                  dataset.rows.map((row, idx) => (
                    <tr key={idx} className="hover:bg-studio-surface-2/40">
                      {row.map((cell, cellIdx) => (
                        <td
                          key={cellIdx}
                          className={`py-2.5 pr-4 ${
                            cellIdx === 0
                              ? 'font-medium text-studio-text-primary'
                              : 'font-mono text-xs text-studio-text-secondary'
                          }`}
                        >
                          {typeof cell === 'number'
                            ? cell.toLocaleString('en-US')
                            : String(cell ?? '-')}
                        </td>
                      ))}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* Export History */}
        <section
          aria-label="Export History"
          className="glass-panel rounded-xl p-6 space-y-4 border border-studio-border-subtle"
        >
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <h2 className="text-base font-semibold">Export History</h2>

            <div className="flex flex-wrap items-center gap-2">
              <Filter className="w-3.5 h-3.5 text-studio-text-muted" />
              <select
                aria-label="Filter history by type"
                value={historyTypeFilter}
                onChange={(e) =>
                  setHistoryTypeFilter(e.target.value as ReportType | 'ALL')
                }
                className="px-2.5 py-1.5 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-xs"
              >
                <option value="ALL">All Types</option>
                {REPORT_TYPE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter history by format"
                value={historyFormatFilter}
                onChange={(e) =>
                  setHistoryFormatFilter(e.target.value as ReportFormat | 'ALL')
                }
                className="px-2.5 py-1.5 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-xs"
              >
                <option value="ALL">All Formats</option>
                <option value="CSV">CSV</option>
                <option value="PDF">PDF</option>
              </select>
            </div>
          </div>

          {isLoading ? (
            <StudioTableSkeleton
              columns={7}
              rows={3}
              label="Loading Export History"
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-studio-border-subtle text-xs font-mono uppercase text-studio-text-muted">
                    <th className="py-2 pr-4">Report</th>
                    <th className="py-2 pr-4">Type</th>
                    <th className="py-2 pr-4">Format</th>
                    <th className="py-2 pr-4">Scope</th>
                    <th className="py-2 pr-4 text-right">Rows</th>
                    <th className="py-2 pr-4 text-right">Size</th>
                    <th className="py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-studio-border-subtle">
                  {filteredHistory.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="p-4">
                        <StudioEmptyState
                          title="No Exported Reports"
                          description="No exported reports match your filters. Adjust filters or generate a new export above."
                          actionLabel="Reset History Filters"
                          onAction={() => {
                            setHistoryTypeFilter('ALL');
                            setHistoryFormatFilter('ALL');
                          }}
                        />
                      </td>
                    </tr>
                  ) : (
                    filteredHistory.map((item) => (
                      <tr key={item.id} className="hover:bg-studio-surface-2/40 motion-snappy">
                        <td className="py-3 pr-4">
                          <p className="font-medium text-studio-text-primary">{item.title}</p>
                          <p className="text-[11px] font-mono text-studio-text-muted">
                            {item.filename}
                          </p>
                        </td>
                        <td className="py-3 pr-4 text-xs text-studio-text-secondary">
                          {REPORT_TYPE_LABELS[item.reportType]}
                        </td>
                        <td className="py-3 pr-4">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-mono font-semibold ${
                              item.format === 'PDF'
                                ? 'bg-studio-accent-red/15 text-studio-accent-red'
                                : 'bg-studio-accent-emerald/15 text-studio-accent-emerald'
                            }`}
                          >
                            {item.format}
                          </span>
                        </td>
                        <td className="py-3 pr-4 text-xs text-studio-text-secondary">
                          {item.channelLabel} ({item.window})
                        </td>
                        <td className="py-3 pr-4 text-right font-mono text-xs">
                          {item.rowCount}
                        </td>
                        <td className="py-3 pr-4 text-right font-mono text-xs">
                          {item.byteSize} B
                        </td>
                        <td className="py-3 text-right space-x-2">
                          <button
                            type="button"
                            onClick={() => handleDownloadExisting(item)}
                            aria-label={`Download ${item.filename}`}
                            className="inline-flex items-center space-x-1 px-2.5 py-1 rounded bg-studio-surface-2 border border-studio-border-medium text-xs hover:text-studio-accent-cyan motion-snappy"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>Download</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteEntry(item.id)}
                            aria-label={`Delete ${item.filename}`}
                            className="inline-flex items-center p-1.5 rounded bg-studio-surface-2 border border-studio-border-medium text-studio-text-secondary hover:text-studio-accent-red motion-snappy"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </main>
    </div>
  );
};
