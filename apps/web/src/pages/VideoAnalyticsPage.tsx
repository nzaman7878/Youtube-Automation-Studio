import React, { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  type AnalyticsWindow,
  type RetentionDropOffSegment,
  type RetentionPoint,
  type TrafficSourceItem,
} from '@yt-studio/shared';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Clock,
  Eye,
  Flame,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { TopNav } from '../components/layout/TopNav';
import { useChannelStore } from '../stores/channel.store';

export interface VideoRetentionSeed {
  videoId: string;
  channelId: string;
  channelTitle?: string;
  youtubeVideoId?: string;
  title: string;
  durationSeconds: number;
  views: number;
  likes: number;
  comments: number;
  ctrPercent: number;
  retentionCurve: RetentionPoint[];
  dropOffInsights: RetentionDropOffSegment[];
  trafficSources: TrafficSourceItem[];
  channelAvgViewPercentage: number;
}

export const DEFAULT_VIDEO_RETENTION_SEEDS: readonly VideoRetentionSeed[] = [
  {
    videoId: 'vid-ana-1',
    channelId: 'ch-demo-1',
    channelTitle: 'Creator Lab Main',
    youtubeVideoId: 'yt_ana_01',
    title: 'YouTube Quota Circuit Breaker Architecture',
    durationSeconds: 720,
    views: 184_200,
    likes: 9_640,
    comments: 642,
    ctrPercent: 6.4,
    channelAvgViewPercentage: 51.2,
    retentionCurve: [
      { second: 0, percentage: 100 },
      { second: 72, percentage: 78 },
      { second: 144, percentage: 70 },
      { second: 216, percentage: 64 },
      { second: 288, percentage: 58 },
      { second: 360, percentage: 53 },
      { second: 432, percentage: 49 },
      { second: 504, percentage: 45 },
      { second: 576, percentage: 41 },
      { second: 648, percentage: 36 },
      { second: 720, percentage: 31 },
    ],
    dropOffInsights: [
      {
        startSecond: 0,
        endSecond: 72,
        startPercentage: 100,
        endPercentage: 78,
        dropPercentage: 22,
        label: 'Opening Hook Transition (First 10%)',
      },
      {
        startSecond: 72,
        endSecond: 144,
        startPercentage: 78,
        endPercentage: 70,
        dropPercentage: 8,
        label: 'Segment 72s–144s Dip',
      },
    ],
    trafficSources: [
      { source: 'BROWSE_FEATURES', views: 77_364, percentage: 42 },
      { source: 'YOUTUBE_SEARCH', views: 51_576, percentage: 28 },
      { source: 'SUGGESTED_VIDEOS', views: 40_524, percentage: 22 },
      { source: 'EXTERNAL', views: 14_736, percentage: 8 },
    ],
  },
  {
    videoId: 'vid-ana-2',
    channelId: 'ch-demo-1',
    channelTitle: 'Creator Lab Main',
    youtubeVideoId: 'yt_ana_02',
    title: 'Resumable Chunked Upload Guide 2026',
    durationSeconds: 540,
    views: 96_400,
    likes: 4_810,
    comments: 318,
    ctrPercent: 5.5,
    channelAvgViewPercentage: 51.2,
    retentionCurve: [
      { second: 0, percentage: 100 },
      { second: 54, percentage: 72 },
      { second: 108, percentage: 62 },
      { second: 162, percentage: 55 },
      { second: 216, percentage: 50 },
      { second: 270, percentage: 45 },
      { second: 324, percentage: 40 },
      { second: 378, percentage: 36 },
      { second: 432, percentage: 32 },
      { second: 486, percentage: 27 },
      { second: 540, percentage: 22 },
    ],
    dropOffInsights: [
      {
        startSecond: 0,
        endSecond: 54,
        startPercentage: 100,
        endPercentage: 72,
        dropPercentage: 28,
        label: 'Opening Hook Transition (First 10%)',
      },
    ],
    trafficSources: [
      { source: 'YOUTUBE_SEARCH', views: 43_380, percentage: 45 },
      { source: 'BROWSE_FEATURES', views: 28_920, percentage: 30 },
      { source: 'SUGGESTED_VIDEOS', views: 14_460, percentage: 15 },
      { source: 'EXTERNAL', views: 9_640, percentage: 10 },
    ],
  },
  {
    videoId: 'vid-ana-3',
    channelId: 'ch-demo-2',
    channelTitle: 'Creator Lab Shorts',
    youtubeVideoId: 'yt_ana_03',
    title: '60s n8n HMAC Webhook Signing Tip',
    durationSeconds: 60,
    views: 312_000,
    likes: 18_250,
    comments: 890,
    ctrPercent: 7.8,
    channelAvgViewPercentage: 74.0,
    retentionCurve: [
      { second: 0, percentage: 100 },
      { second: 6, percentage: 92 },
      { second: 12, percentage: 87 },
      { second: 18, percentage: 83 },
      { second: 24, percentage: 79 },
      { second: 30, percentage: 76 },
      { second: 36, percentage: 73 },
      { second: 42, percentage: 70 },
      { second: 48, percentage: 67 },
      { second: 54, percentage: 64 },
      { second: 60, percentage: 61 },
    ],
    dropOffInsights: [
      {
        startSecond: 0,
        endSecond: 6,
        startPercentage: 100,
        endPercentage: 92,
        dropPercentage: 8,
        label: 'Opening Hook Transition (First 10%)',
      },
    ],
    trafficSources: [
      { source: 'BROWSE_FEATURES', views: 171_600, percentage: 55 },
      { source: 'SUGGESTED_VIDEOS', views: 78_000, percentage: 25 },
      { source: 'YOUTUBE_SEARCH', views: 46_800, percentage: 15 },
      { source: 'EXTERNAL', views: 15_600, percentage: 5 },
    ],
  },
];

const SOURCE_LABELS: Record<TrafficSourceItem['source'], string> = {
  BROWSE_FEATURES: 'Browse Features',
  YOUTUBE_SEARCH: 'YouTube Search',
  SUGGESTED_VIDEOS: 'Suggested Videos',
  EXTERNAL: 'External Referrals',
  DIRECT_UNKNOWN: 'Direct / Unknown',
};

function formatDuration(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export interface VideoAnalyticsPageProps {
  initialVideos?: readonly VideoRetentionSeed[];
  onRunRetentionDiagnosis?: (input: {
    videoId: string;
    window: AnalyticsWindow;
    averageViewPercentage: number;
    channelAvgViewPercentage: number;
  }) => Promise<string> | string;
}

export const VideoAnalyticsPage: React.FC<VideoAnalyticsPageProps> = ({
  initialVideos = DEFAULT_VIDEO_RETENTION_SEEDS,
  onRunRetentionDiagnosis,
}) => {
  const { videoId: routeVideoId } = useParams<{ videoId?: string }>();
  const { selectedChannelId } = useChannelStore();
  const [window, setWindow] = useState<AnalyticsWindow>('28D');
  const [selectedVideoId, setSelectedVideoId] = useState<string>(
    routeVideoId ?? initialVideos[0]?.videoId ?? '',
  );
  const [diagnosis, setDiagnosis] = useState<string | null>(null);
  const [isDiagnosing, setIsDiagnosing] = useState(false);

  const channelVideos = useMemo(() => {
    if (!selectedChannelId || selectedChannelId === 'ALL') {
      return [...initialVideos];
    }
    return initialVideos.filter((v) => v.channelId === selectedChannelId);
  }, [initialVideos, selectedChannelId]);

  const activeVideo = useMemo(
    () =>
      channelVideos.find((v) => v.videoId === selectedVideoId) ??
      channelVideos[0] ??
      null,
    [channelVideos, selectedVideoId],
  );

  const computedMetrics = useMemo(() => {
    if (!activeVideo) return null;
    const factor = window === '7D' ? 0.28 : window === '28D' ? 1 : 2.4;
    const views = Math.round(activeVideo.views * factor);
    const avgPct = Number(
      (
        activeVideo.retentionCurve.reduce((sum, p) => sum + p.percentage, 0) /
        Math.max(1, activeVideo.retentionCurve.length)
      ).toFixed(1),
    );
    const avgViewDurationSeconds = Math.round(
      activeVideo.durationSeconds * (avgPct / 100),
    );
    const watchTimeHours = Number(
      ((views * avgViewDurationSeconds) / 3600).toFixed(1),
    );
    const engagementRatePercent =
      activeVideo.views > 0
        ? Number(
            (
              ((activeVideo.likes + activeVideo.comments) / activeVideo.views) *
              100
            ).toFixed(2),
          )
        : 0;
    const benchmarkDelta = Number(
      (avgPct - activeVideo.channelAvgViewPercentage).toFixed(1),
    );
    const hookRetention = activeVideo.retentionCurve[1]?.percentage ?? avgPct;

    return {
      views,
      avgPct,
      avgViewDurationSeconds,
      watchTimeHours,
      engagementRatePercent,
      benchmarkDelta,
      hookRetention,
    };
  }, [activeVideo, window]);

  const svgPolylinePoints = useMemo(() => {
    if (!activeVideo || activeVideo.retentionCurve.length === 0) return '';
    const maxSec = Math.max(1, activeVideo.durationSeconds);
    return activeVideo.retentionCurve
      .map((pt) => {
        const x = Math.round((pt.second / maxSec) * 600);
        const y = Math.round(160 - (pt.percentage / 100) * 140);
        return `${x},${y}`;
      })
      .join(' ');
  }, [activeVideo]);

  const handleDiagnose = async () => {
    if (!activeVideo || !computedMetrics) return;
    setIsDiagnosing(true);
    try {
      const result = onRunRetentionDiagnosis
        ? await onRunRetentionDiagnosis({
            videoId: activeVideo.videoId,
            window,
            averageViewPercentage: computedMetrics.avgPct,
            channelAvgViewPercentage: activeVideo.channelAvgViewPercentage,
          })
        : `"${activeVideo.title}" holds ${computedMetrics.hookRetention}% past the first 10% and averages ${computedMetrics.avgPct}% overall (${computedMetrics.benchmarkDelta >= 0 ? '+' : ''}${computedMetrics.benchmarkDelta}% vs channel baseline). Tighten transitions around the first drop segment to lift watch time.`;
      setDiagnosis(result);
    } finally {
      setIsDiagnosing(false);
    }
  };

  return (
    <div className="min-h-screen bg-studio-bg-primary text-studio-text-primary">
      <TopNav />

      <main id="main-content" tabIndex={-1} className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1">
            <Link
              to="/analytics"
              className="inline-flex items-center space-x-1.5 text-xs font-mono text-studio-accent-cyan hover:underline"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to Channel Overview</span>
            </Link>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">
              Video Retention &amp; Audience Analytics
            </h1>
            <p className="text-sm text-studio-text-secondary">
              Inspect second-by-second audience retention curves, hook hold rate, drop-off timestamps, and traffic source attribution.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <select
              aria-label="Select video analytics target"
              value={activeVideo?.videoId ?? ''}
              onChange={(e) => {
                setSelectedVideoId(e.target.value);
                setDiagnosis(null);
              }}
              className="px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-xs font-medium text-studio-text-primary"
            >
              {channelVideos.map((vid) => (
                <option key={vid.videoId} value={vid.videoId}>
                  {vid.title}
                </option>
              ))}
            </select>

            <div
              role="group"
              aria-label="Video analytics time window"
              className="inline-flex rounded-lg bg-studio-surface-2 border border-studio-border-medium p-0.5"
            >
              {(['7D', '28D', '90D'] as const).map((w) => (
                <button
                  key={w}
                  type="button"
                  aria-pressed={window === w}
                  onClick={() => setWindow(w)}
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
              disabled={!activeVideo || isDiagnosing}
              onClick={() => void handleDiagnose()}
              className="inline-flex items-center space-x-2 px-4 py-2 rounded-lg bg-studio-accent-cyan text-studio-bg-primary text-xs font-semibold hover:opacity-90 disabled:opacity-50"
            >
              <Sparkles className="w-4 h-4" />
              <span>{isDiagnosing ? 'Analyzing...' : 'AI Retention Diagnosis'}</span>
            </button>
          </div>
        </div>

        {activeVideo && computedMetrics ? (
          <>
            <section
              aria-label="Video Analytics KPIs"
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4"
            >
              <div className="glass-panel rounded-xl p-4 space-y-1">
                <span className="text-xs font-mono uppercase text-studio-text-muted flex items-center space-x-1">
                  <Eye className="w-3.5 h-3.5 text-studio-accent-cyan" />
                  <span>Views ({window})</span>
                </span>
                <p className="text-2xl font-bold">
                  {computedMetrics.views.toLocaleString('en-US')}
                </p>
              </div>

              <div className="glass-panel rounded-xl p-4 space-y-1">
                <span className="text-xs font-mono uppercase text-studio-text-muted flex items-center space-x-1">
                  <Clock className="w-3.5 h-3.5 text-studio-accent-amber" />
                  <span>Avg View Duration</span>
                </span>
                <p className="text-2xl font-bold text-studio-accent-amber">
                  {formatDuration(computedMetrics.avgViewDurationSeconds)}
                </p>
                <p className="text-[11px] font-mono text-studio-text-muted">
                  of {formatDuration(activeVideo.durationSeconds)} runtime
                </p>
              </div>

              <div className="glass-panel rounded-xl p-4 space-y-1">
                <span className="text-xs font-mono uppercase text-studio-text-muted flex items-center space-x-1">
                  <Activity className="w-3.5 h-3.5 text-studio-accent-emerald" />
                  <span>Avg Percentage Viewed</span>
                </span>
                <p className="text-2xl font-bold text-studio-accent-emerald">
                  {computedMetrics.avgPct.toFixed(1)}%
                </p>
                <p className="text-[11px] font-mono text-studio-text-secondary">
                  {computedMetrics.benchmarkDelta >= 0 ? '+' : ''}
                  {computedMetrics.benchmarkDelta}% vs channel avg
                </p>
              </div>

              <div className="glass-panel rounded-xl p-4 space-y-1">
                <span className="text-xs font-mono uppercase text-studio-text-muted flex items-center space-x-1">
                  <TrendingUp className="w-3.5 h-3.5 text-studio-accent-cyan" />
                  <span>Watch Time (hrs)</span>
                </span>
                <p className="text-2xl font-bold text-studio-accent-cyan">
                  {computedMetrics.watchTimeHours.toLocaleString('en-US')}
                </p>
              </div>

              <div className="glass-panel rounded-xl p-4 space-y-1">
                <span className="text-xs font-mono uppercase text-studio-text-muted flex items-center space-x-1">
                  <Flame className="w-3.5 h-3.5 text-studio-accent-red" />
                  <span>CTR &amp; Engagement</span>
                </span>
                <p className="text-2xl font-bold">
                  {activeVideo.ctrPercent.toFixed(1)}% CTR
                </p>
                <p className="text-[11px] font-mono text-studio-text-secondary">
                  {computedMetrics.engagementRatePercent.toFixed(2)}% engage
                </p>
              </div>
            </section>

            {diagnosis && (
              <div
                role="status"
                aria-label="AI Retention Diagnosis Result"
                className="glass-panel rounded-xl p-4 border border-studio-accent-cyan/40 bg-studio-accent-cyan/5 text-sm text-studio-text-primary flex items-start space-x-3"
              >
                <Sparkles className="w-4 h-4 text-studio-accent-cyan shrink-0 mt-0.5" />
                <p>{diagnosis}</p>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Audience Retention Curve */}
              <section
                aria-label="Audience Retention Curve"
                className="lg:col-span-8 glass-panel rounded-xl p-6 space-y-4 border border-studio-border-subtle"
              >
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-base font-semibold">{activeVideo.title}</h2>
                    <p className="text-xs text-studio-text-secondary">
                      Relative Audience Retention Curve (Hook Hold:{' '}
                      <span className="font-mono text-studio-accent-emerald">
                        {computedMetrics.hookRetention}%
                      </span>
                      )
                    </p>
                  </div>
                  <span className="text-xs font-mono text-studio-text-muted">
                    {activeVideo.youtubeVideoId ?? activeVideo.videoId}
                  </span>
                </div>

                <div className="w-full overflow-hidden rounded-lg bg-studio-surface-2/60 p-4 border border-studio-border-subtle">
                  <svg
                    viewBox="0 0 600 170"
                    role="img"
                    aria-label={`Retention curve SVG for ${activeVideo.title}`}
                    className="w-full h-44"
                  >
                    <line
                      x1="0"
                      y1="90"
                      x2="600"
                      y2="90"
                      stroke="currentColor"
                      strokeDasharray="4 4"
                      className="text-studio-border-medium"
                    />
                    <polyline
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="3"
                      className="text-studio-accent-cyan"
                      points={svgPolylinePoints}
                    />
                  </svg>
                </div>

                <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                  {activeVideo.retentionCurve.map((pt) => (
                    <div
                      key={pt.second}
                      className="p-2 rounded-lg bg-studio-surface-2 border border-studio-border-subtle text-center"
                    >
                      <p className="text-[10px] font-mono text-studio-text-muted">
                        {formatDuration(pt.second)}
                      </p>
                      <p className="text-xs font-bold text-studio-accent-cyan">
                        {pt.percentage}%
                      </p>
                    </div>
                  ))}
                </div>
              </section>

              {/* Drop-Off Insights & Traffic Sources */}
              <aside className="lg:col-span-4 space-y-6">
                <section
                  aria-label="Key Drop-Off Segments"
                  className="glass-panel rounded-xl p-5 space-y-3 border border-studio-border-subtle"
                >
                  <h2 className="text-sm font-semibold flex items-center space-x-2">
                    <AlertTriangle className="w-4 h-4 text-studio-accent-amber" />
                    <span>Key Drop-Off Segments</span>
                  </h2>
                  <div className="space-y-2.5">
                    {activeVideo.dropOffInsights.map((seg) => (
                      <div
                        key={`${seg.startSecond}-${seg.endSecond}`}
                        className="p-3 rounded-lg bg-studio-surface-2 border border-studio-border-subtle space-y-1"
                      >
                        <div className="flex justify-between text-xs font-semibold">
                          <span>{seg.label}</span>
                          <span className="font-mono text-studio-accent-red">
                            -{seg.dropPercentage}%
                          </span>
                        </div>
                        <p className="text-[11px] font-mono text-studio-text-muted">
                          {formatDuration(seg.startSecond)} → {formatDuration(seg.endSecond)} ({seg.startPercentage}% → {seg.endPercentage}%)
                        </p>
                      </div>
                    ))}
                  </div>
                </section>

                <section
                  aria-label="Traffic Sources Breakdown"
                  className="glass-panel rounded-xl p-5 space-y-3 border border-studio-border-subtle"
                >
                  <h2 className="text-sm font-semibold">Traffic Sources</h2>
                  <div className="space-y-3">
                    {activeVideo.trafficSources.map((src) => (
                      <div key={src.source} className="space-y-1">
                        <div className="flex justify-between text-xs">
                          <span>{SOURCE_LABELS[src.source]}</span>
                          <span className="font-mono text-studio-text-secondary">
                            {src.percentage}% ({src.views.toLocaleString('en-US')})
                          </span>
                        </div>
                        <div className="w-full h-2 rounded-full bg-studio-surface-2 overflow-hidden">
                          <div
                            className="h-full bg-studio-accent-emerald"
                            style={{ width: `${src.percentage}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              </aside>
            </div>
          </>
        ) : (
          <div className="glass-panel rounded-xl p-10 text-center text-sm text-studio-text-secondary">
            No videos available for the selected channel scope.
          </div>
        )}
      </main>
    </div>
  );
};
