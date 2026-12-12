import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  buildPdfReportBytes,
  formatCsvTable,
  MetricTrend,
  type AnalyticsWindow,
  type ChannelAnalyticsTopVideo,
  type ChannelOverviewDailyPoint,
} from '@yt-studio/shared';
import {
  BarChart3,
  Clock,
  Eye,
  FileDown,
  FileSpreadsheet,
  FileText,
  Flame,
  Sparkles,
  TrendingDown,
  TrendingUp,
  Users,
} from 'lucide-react';
import { TopNav } from '../components/layout/TopNav';
import { useChannelStore } from '../stores/channel.store';
import { triggerBrowserBlobDownload } from './ReportsPage';

export interface ChannelAnalyticsVideoSeed extends ChannelAnalyticsTopVideo {
  channelTitle?: string;
}

export const DEFAULT_ANALYTICS_VIDEOS: readonly ChannelAnalyticsVideoSeed[] = [
  {
    videoId: 'vid-ana-1',
    channelId: 'ch-demo-1',
    channelTitle: 'Creator Lab Main',
    youtubeVideoId: 'yt_ana_01',
    title: 'YouTube Quota Circuit Breaker Architecture',
    views: 184_200,
    likes: 9_640,
    comments: 642,
    estimatedWatchTimeHours: 14_820.5,
    engagementRatePercent: 5.58,
  },
  {
    videoId: 'vid-ana-2',
    channelId: 'ch-demo-1',
    channelTitle: 'Creator Lab Main',
    youtubeVideoId: 'yt_ana_02',
    title: 'Resumable Chunked Upload Guide 2026',
    views: 96_400,
    likes: 4_810,
    comments: 318,
    estimatedWatchTimeHours: 7_420.0,
    engagementRatePercent: 5.32,
  },
  {
    videoId: 'vid-ana-3',
    channelId: 'ch-demo-2',
    channelTitle: 'Creator Lab Shorts',
    youtubeVideoId: 'yt_ana_03',
    title: '60s n8n HMAC Webhook Signing Tip',
    views: 312_000,
    likes: 18_250,
    comments: 890,
    estimatedWatchTimeHours: 4_680.0,
    engagementRatePercent: 6.13,
  },
];

const WINDOW_SCALES: Record<AnalyticsWindow, { days: number; factor: number }> = {
  '7D': { days: 7, factor: 0.28 },
  '28D': { days: 28, factor: 1.0 },
  '90D': { days: 90, factor: 2.6 },
};

export interface ChannelAnalyticsPageProps {
  initialVideos?: readonly ChannelAnalyticsVideoSeed[];
  onWindowChange?: (window: AnalyticsWindow) => void;
  onRunAiDiagnosis?: (input: {
    channelId: string;
    window: AnalyticsWindow;
    totalViews: number;
    avgEngagementRatePercent: number;
  }) => Promise<string> | string;
}

export const ChannelAnalyticsPage: React.FC<ChannelAnalyticsPageProps> = ({
  initialVideos = DEFAULT_ANALYTICS_VIDEOS,
  onWindowChange,
  onRunAiDiagnosis,
}) => {
  const { channels, selectedChannelId } = useChannelStore();
  const [window, setWindow] = useState<AnalyticsWindow>('28D');
  const [sortBy, setSortBy] = useState<'views' | 'watchTime' | 'engagement'>('views');
  const [aiDiagnosis, setAiDiagnosis] = useState<string | null>(null);
  const [isDiagnosing, setIsDiagnosing] = useState(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  const scopedChannels = useMemo(() => {
    if (!selectedChannelId || selectedChannelId === 'ALL') return channels;
    return channels.filter((c) => c.id === selectedChannelId);
  }, [channels, selectedChannelId]);

  const scopedVideos = useMemo(() => {
    const filtered =
      !selectedChannelId || selectedChannelId === 'ALL'
        ? [...initialVideos]
        : initialVideos.filter((v) => v.channelId === selectedChannelId);

    return filtered.sort((a, b) => {
      if (sortBy === 'watchTime') {
        return b.estimatedWatchTimeHours - a.estimatedWatchTimeHours;
      }
      if (sortBy === 'engagement') {
        return b.engagementRatePercent - a.engagementRatePercent;
      }
      return b.views - a.views;
    });
  }, [initialVideos, selectedChannelId, sortBy]);

  const kpis = useMemo(() => {
    const scale = WINDOW_SCALES[window].factor;
    const totalSubscribers = scopedChannels.reduce(
      (sum, c) => sum + c.subscriberCount,
      0,
    );
    const baseViews = scopedVideos.reduce((sum, v) => sum + v.views, 0);
    const totalViews = Math.round(baseViews * scale);
    const totalWatchTimeHours = Number(
      (
        scopedVideos.reduce((sum, v) => sum + v.estimatedWatchTimeHours, 0) * scale
      ).toFixed(1),
    );
    const totalLikes = Math.round(
      scopedVideos.reduce((sum, v) => sum + v.likes, 0) * scale,
    );
    const totalComments = Math.round(
      scopedVideos.reduce((sum, v) => sum + v.comments, 0) * scale,
    );
    const avgEngagementRatePercent =
      totalViews > 0
        ? Number((((totalLikes + totalComments) / totalViews) * 100).toFixed(2))
        : 0;
    const netSubscribersDelta = Math.round(totalSubscribers * 0.04 * scale);
    const ctrPercent = totalViews > 0 ? 5.9 : 0;

    return {
      totalViews,
      totalSubscribers,
      totalWatchTimeHours,
      netSubscribersDelta,
      avgEngagementRatePercent,
      ctrPercent,
      viewsTrend: MetricTrend.UP,
    };
  }, [scopedChannels, scopedVideos, window]);

  const dailySeries = useMemo<ChannelOverviewDailyPoint[]>(() => {
    const { days } = WINDOW_SCALES[window];
    const displayDays = Math.min(days, 14);
    const perDayViews = Math.max(0, Math.round(kpis.totalViews / days));
    const anchorMs = Date.UTC(2026, 11, 7);

    const points: ChannelOverviewDailyPoint[] = [];
    for (let i = displayDays - 1; i >= 0; i -= 1) {
      const dt = new Date(anchorMs - i * 86_400_000);
      const factor = 0.8 + ((displayDays - i) % 5) * 0.1;
      const views = Math.round(perDayViews * factor);
      points.push({
        date: dt.toISOString().slice(0, 10),
        views,
        watchTimeHours: Number((views * 0.045).toFixed(1)),
        subscribersNet: Math.max(1, Math.round(kpis.netSubscribersDelta / days)),
        impressions: Math.round(views * 14),
        ctrPercent: 5.9,
      });
    }
    return points;
  }, [window, kpis]);

  const maxDailyViews = useMemo(
    () => Math.max(1, ...dailySeries.map((d) => d.views)),
    [dailySeries],
  );

  const handleSelectWindow = (nextWindow: AnalyticsWindow) => {
    setWindow(nextWindow);
    onWindowChange?.(nextWindow);
  };

  const handleQuickExport = (format: 'CSV' | 'PDF') => {
    const scale = WINDOW_SCALES[window].factor;
    const headers = [
      'Video Title',
      'Channel',
      'Views',
      'Watch Time (hrs)',
      'Engagement (%)',
    ];
    const rows = scopedVideos.map((v) => [
      v.title,
      v.channelTitle ?? v.channelId,
      Math.round(v.views * scale),
      Number((v.estimatedWatchTimeHours * scale).toFixed(1)),
      v.engagementRatePercent,
    ]);
    const filename = `yt-studio-channel-analytics-${window.toLowerCase()}.${format.toLowerCase()}`;

    if (format === 'CSV') {
      const csvBytes = new TextEncoder().encode(formatCsvTable(headers, rows));
      triggerBrowserBlobDownload(csvBytes, filename, 'text/csv; charset=utf-8');
    } else {
      const pdfBytes = buildPdfReportBytes({
        title: `Channel Analytics Overview (${window})`,
        subtitle: `Scope: ${selectedChannelId === 'ALL' ? 'All Connected Channels' : selectedChannelId}`,
        generatedAt: new Date().toISOString(),
        kpis: [
          { label: `Views (${window})`, value: kpis.totalViews.toLocaleString('en-US') },
          {
            label: 'Watch Time (hrs)',
            value: kpis.totalWatchTimeHours.toLocaleString('en-US'),
          },
          {
            label: 'Engagement Rate',
            value: `${kpis.avgEngagementRatePercent.toFixed(2)}%`,
          },
        ],
        headers,
        rows,
      });
      triggerBrowserBlobDownload(pdfBytes, filename, 'application/pdf');
    }
    setExportNotice(`Generated ${format} export "${filename}" (${rows.length} rows).`);
  };

  const handleDiagnose = async () => {
    setIsDiagnosing(true);
    try {
      const result = onRunAiDiagnosis
        ? await onRunAiDiagnosis({
            channelId: selectedChannelId,
            window,
            totalViews: kpis.totalViews,
            avgEngagementRatePercent: kpis.avgEngagementRatePercent,
          })
        : `Channel ${selectedChannelId === 'ALL' ? 'portfolio' : selectedChannelId} generated ${kpis.totalViews.toLocaleString('en-US')} views (${window}) at ${kpis.avgEngagementRatePercent}% engagement. Double down on top architecture tutorials.`;
      setAiDiagnosis(result);
    } finally {
      setIsDiagnosing(false);
    }
  };

  return (
    <div className="min-h-screen bg-studio-bg-primary text-studio-text-primary">
      <TopNav />

      <main id="main-content" tabIndex={-1} className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center space-x-2 text-xs font-mono uppercase tracking-wider text-studio-accent-cyan">
              <BarChart3 className="w-4 h-4" />
              <span>Channel Performance &amp; Growth</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">
              Channel Analytics Overview
            </h1>
            <p className="text-sm text-studio-text-secondary">
              Track subscriber growth, views, watch-time hours, CTR, and top-performing videos across your connected channels.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div
              role="group"
              aria-label="Analytics time window"
              className="inline-flex rounded-lg bg-studio-surface-2 border border-studio-border-medium p-0.5"
            >
              {(['7D', '28D', '90D'] as const).map((w) => (
                <button
                  key={w}
                  type="button"
                  aria-pressed={window === w}
                  onClick={() => handleSelectWindow(w)}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                    window === w
                      ? 'bg-studio-accent-cyan/15 text-studio-accent-cyan'
                      : 'text-studio-text-secondary hover:text-studio-text-primary'
                  }`}
                >
                  {w}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => handleQuickExport('CSV')}
              className="inline-flex items-center space-x-1.5 px-3 py-2 rounded-lg bg-studio-surface-1 border border-studio-border-subtle hover:border-studio-border-medium text-xs font-medium text-studio-text-secondary hover:text-studio-text-primary transition-colors"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-studio-accent-emerald" />
              <span>Export CSV</span>
            </button>

            <button
              type="button"
              onClick={() => handleQuickExport('PDF')}
              className="inline-flex items-center space-x-1.5 px-3 py-2 rounded-lg bg-studio-surface-1 border border-studio-border-subtle hover:border-studio-border-medium text-xs font-medium text-studio-text-secondary hover:text-studio-text-primary transition-colors"
            >
              <FileText className="w-3.5 h-3.5 text-studio-accent-red" />
              <span>Export PDF</span>
            </button>

            <Link
              to="/reports"
              className="inline-flex items-center space-x-1.5 px-3 py-2 rounded-lg bg-studio-surface-1 border border-studio-border-subtle hover:border-studio-border-medium text-xs font-medium text-studio-text-secondary hover:text-studio-text-primary transition-colors"
            >
              <FileDown className="w-3.5 h-3.5 text-studio-accent-cyan" />
              <span>Reports Center</span>
            </Link>

            <button
              type="button"
              disabled={isDiagnosing}
              onClick={() => void handleDiagnose()}
              className="inline-flex items-center space-x-2 px-4 py-2 rounded-lg bg-studio-accent-cyan text-studio-bg-primary text-xs font-semibold hover:opacity-90 disabled:opacity-50"
            >
              <Sparkles className="w-4 h-4" />
              <span>{isDiagnosing ? 'Analyzing...' : 'AI Channel Diagnosis'}</span>
            </button>
          </div>
        </div>

        {/* KPI Grid */}
        <section
          aria-label="Channel Analytics KPIs"
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4"
        >
          <div className="glass-panel rounded-xl p-4 space-y-1">
            <span className="text-xs font-mono uppercase text-studio-text-muted flex items-center space-x-1">
              <Eye className="w-3.5 h-3.5 text-studio-accent-cyan" />
              <span>Views ({window})</span>
            </span>
            <p className="text-2xl font-bold text-studio-text-primary">
              {kpis.totalViews.toLocaleString('en-US')}
            </p>
          </div>

          <div className="glass-panel rounded-xl p-4 space-y-1">
            <span className="text-xs font-mono uppercase text-studio-text-muted flex items-center space-x-1">
              <Clock className="w-3.5 h-3.5 text-studio-accent-amber" />
              <span>Watch Time (hrs)</span>
            </span>
            <p className="text-2xl font-bold text-studio-accent-amber">
              {kpis.totalWatchTimeHours.toLocaleString('en-US')}
            </p>
          </div>

          <div className="glass-panel rounded-xl p-4 space-y-1">
            <span className="text-xs font-mono uppercase text-studio-text-muted flex items-center space-x-1">
              <Users className="w-3.5 h-3.5 text-studio-accent-emerald" />
              <span>Subscribers</span>
            </span>
            <p className="text-2xl font-bold text-studio-accent-emerald">
              {kpis.totalSubscribers.toLocaleString('en-US')}
            </p>
            <p className="text-[11px] font-mono text-studio-accent-emerald flex items-center space-x-1">
              {kpis.viewsTrend === MetricTrend.UP ? (
                <TrendingUp className="w-3 h-3" />
              ) : (
                <TrendingDown className="w-3 h-3" />
              )}
              <span>+{kpis.netSubscribersDelta.toLocaleString('en-US')} ({window})</span>
            </p>
          </div>

          <div className="glass-panel rounded-xl p-4 space-y-1">
            <span className="text-xs font-mono uppercase text-studio-text-muted flex items-center space-x-1">
              <Flame className="w-3.5 h-3.5 text-studio-accent-red" />
              <span>Engagement Rate</span>
            </span>
            <p className="text-2xl font-bold text-studio-accent-cyan">
              {kpis.avgEngagementRatePercent.toFixed(2)}%
            </p>
          </div>

          <div className="glass-panel rounded-xl p-4 space-y-1">
            <span className="text-xs font-mono uppercase text-studio-text-muted">
              Impressions CTR
            </span>
            <p className="text-2xl font-bold text-studio-text-primary">
              {kpis.ctrPercent.toFixed(1)}%
            </p>
          </div>
        </section>

        {exportNotice && (
          <div
            role="status"
            aria-label="Analytics Export Status"
            className="glass-panel rounded-xl p-3 border border-studio-accent-emerald/40 bg-studio-accent-emerald/5 text-xs text-studio-accent-emerald"
          >
            {exportNotice}
          </div>
        )}

        {aiDiagnosis && (
          <div
            role="status"
            aria-label="AI Channel Diagnosis Result"
            className="glass-panel rounded-xl p-4 border border-studio-accent-cyan/40 bg-studio-accent-cyan/5 text-sm text-studio-text-primary flex items-start space-x-3"
          >
            <Sparkles className="w-4 h-4 text-studio-accent-cyan shrink-0 mt-0.5" />
            <p>{aiDiagnosis}</p>
          </div>
        )}

        {/* Daily Views Chart */}
        <section
          aria-label="Daily Views Trend"
          className="glass-panel rounded-xl p-6 space-y-4 border border-studio-border-subtle"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold">Daily Views Trend (Recent Points)</h2>
            <span className="text-xs font-mono text-studio-text-muted">
              Scope: {selectedChannelId === 'ALL' ? 'All Connected Channels' : selectedChannelId}
            </span>
          </div>

          <div className="h-44 flex items-end gap-2 pt-4">
            {dailySeries.map((point) => {
              const heightPct = Math.max(8, Math.round((point.views / maxDailyViews) * 100));
              return (
                <div
                  key={point.date}
                  className="flex-1 flex flex-col items-center gap-1.5 group"
                >
                  <span className="text-[10px] font-mono text-studio-text-muted opacity-80">
                    {point.views.toLocaleString('en-US')}
                  </span>
                  <div className="w-full h-28 flex items-end">
                    <div
                      aria-label={`Bar ${point.date}: ${point.views} views`}
                      style={{ height: `${heightPct}%` }}
                      className="w-full rounded-t bg-gradient-to-t from-studio-accent-cyan/60 to-studio-accent-cyan transition-all"
                    />
                  </div>
                  <span className="text-[10px] font-mono text-studio-text-muted">
                    {point.date.slice(5)}
                  </span>
                </div>
              );
            })}
          </div>
        </section>

        {/* Top Performing Videos Table */}
        <section
          aria-label="Top Performing Videos"
          className="glass-panel rounded-xl p-6 space-y-4 border border-studio-border-subtle"
        >
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <h2 className="text-base font-semibold">Top Performing Videos</h2>
            <select
              aria-label="Sort top videos"
              value={sortBy}
              onChange={(e) =>
                setSortBy(e.target.value as 'views' | 'watchTime' | 'engagement')
              }
              className="px-3 py-1.5 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-xs text-studio-text-primary"
            >
              <option value="views">Sort by Views</option>
              <option value="watchTime">Sort by Watch Time (hrs)</option>
              <option value="engagement">Sort by Engagement Rate</option>
            </select>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-studio-border-subtle text-xs font-mono uppercase text-studio-text-muted">
                  <th className="py-2 pr-4">Video</th>
                  <th className="py-2 pr-4">Channel</th>
                  <th className="py-2 pr-4 text-right">Views</th>
                  <th className="py-2 pr-4 text-right">Watch Time (hrs)</th>
                  <th className="py-2 text-right">Engagement</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-studio-border-subtle">
                {scopedVideos.map((vid) => (
                  <tr key={vid.videoId} className="hover:bg-studio-surface-2/40">
                    <td className="py-3 pr-4 font-medium text-studio-text-primary">
                      <Link
                        to={`/analytics/videos/${vid.videoId}`}
                        className="hover:text-studio-accent-cyan hover:underline transition-colors"
                      >
                        {vid.title}
                      </Link>
                    </td>
                    <td className="py-3 pr-4 text-xs text-studio-text-secondary">
                      {vid.channelTitle ?? vid.channelId}
                    </td>
                    <td className="py-3 pr-4 text-right font-mono">
                      {vid.views.toLocaleString('en-US')}
                    </td>
                    <td className="py-3 pr-4 text-right font-mono text-studio-accent-amber">
                      {vid.estimatedWatchTimeHours.toLocaleString('en-US')}
                    </td>
                    <td className="py-3 text-right font-mono text-studio-accent-emerald">
                      {vid.engagementRatePercent.toFixed(2)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </div>
  );
};
