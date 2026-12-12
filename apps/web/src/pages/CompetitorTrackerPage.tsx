import React, { useMemo, useState } from 'react';
import {
  type CompetitorRecentVideo,
  type CompetitorStatus,
  type CreateCompetitorInput,
} from '@yt-studio/shared';
import {
  Flame,
  Plus,
  Radar,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  TrendingUp,
  Users,
} from 'lucide-react';
import { TopNav } from '../components/layout/TopNav';
import { useChannelStore } from '../stores/channel.store';

export interface CompetitorCardView {
  id: string;
  channelId?: string;
  youtubeChannelId: string;
  title: string;
  handle?: string;
  status: CompetitorStatus;
  nicheTags: string[];
  subscriberCount: number;
  totalViews: number;
  videoCount: number;
  avgViewsPerVideo: number;
  uploadCadencePerWeek: number;
  recentVideos: CompetitorRecentVideo[];
  lastSyncedAt: string;
}

export const DEFAULT_DEMO_COMPETITORS: readonly CompetitorCardView[] = [
  {
    id: 'comp-1',
    channelId: 'ch-demo-1',
    youtubeChannelId: 'UC_COMP_SYS_01',
    title: 'ByteScale Architecture',
    handle: '@bytescale',
    status: 'ACTIVE',
    nicheTags: ['system-design', 'redis', 'typescript'],
    subscriberCount: 285_000,
    totalViews: 24_600_000,
    videoCount: 164,
    avgViewsPerVideo: 150_000,
    uploadCadencePerWeek: 2.5,
    lastSyncedAt: '2026-12-07T18:00:00.000Z',
    recentVideos: [
      {
        youtubeVideoId: 'yt_comp_v1',
        title: 'Why Token Buckets Fail Without Lua Atomicity',
        publishedAt: new Date('2026-12-06T15:00:00.000Z'),
        views: 94_000,
        likes: 4_120,
        comments: 310,
        durationSeconds: 780,
        viewsPerHour: 3120.5,
      },
      {
        youtubeVideoId: 'yt_comp_v2',
        title: 'Multi-Region MongoDB Change Streams In Production',
        publishedAt: new Date('2026-12-03T15:00:00.000Z'),
        views: 118_000,
        likes: 5_200,
        comments: 420,
        durationSeconds: 920,
        viewsPerHour: 1180.0,
      },
    ],
  },
  {
    id: 'comp-2',
    channelId: 'ch-demo-2',
    youtubeChannelId: 'UC_COMP_SHORTS_02',
    title: 'Workflow Minute',
    handle: '@workflowminute',
    status: 'ACTIVE',
    nicheTags: ['n8n', 'automation', 'shorts'],
    subscriberCount: 112_000,
    totalViews: 9_800_000,
    videoCount: 245,
    avgViewsPerVideo: 40_000,
    uploadCadencePerWeek: 5.0,
    lastSyncedAt: '2026-12-07T17:30:00.000Z',
    recentVideos: [
      {
        youtubeVideoId: 'yt_comp_v3',
        title: '60s Webhook Signature Verification Mistake',
        publishedAt: new Date('2026-12-06T12:00:00.000Z'),
        views: 142_000,
        likes: 8_900,
        comments: 290,
        durationSeconds: 58,
        viewsPerHour: 4450.2,
      },
    ],
  },
];

export interface CompetitorTrackerPageProps {
  initialCompetitors?: readonly CompetitorCardView[];
  onTrackCompetitor?: (input: CreateCompetitorInput) => Promise<void> | void;
  onSyncCompetitor?: (competitorId: string) => Promise<void> | void;
  onRemoveCompetitor?: (competitorId: string) => Promise<void> | void;
  onGenerateGapBrief?: (input: {
    channelId: string;
    competitors: readonly CompetitorCardView[];
  }) => Promise<string> | string;
}

export const CompetitorTrackerPage: React.FC<CompetitorTrackerPageProps> = ({
  initialCompetitors = DEFAULT_DEMO_COMPETITORS,
  onTrackCompetitor,
  onSyncCompetitor,
  onRemoveCompetitor,
  onGenerateGapBrief,
}) => {
  const { channels, selectedChannelId } = useChannelStore();
  const [competitors, setCompetitors] = useState<CompetitorCardView[]>([
    ...initialCompetitors,
  ]);
  const [nicheFilter, setNicheFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [showAddForm, setShowAddForm] = useState(false);

  const [ytChannelIdInput, setYtChannelIdInput] = useState('');
  const [titleInput, setTitleInput] = useState('');
  const [handleInput, setHandleInput] = useState('');
  const [tagsInput, setTagsInput] = useState('');
  const [subsInput, setSubsInput] = useState('50000');
  const [cadenceInput, setCadenceInput] = useState('2');

  const [gapBrief, setGapBrief] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const channelCompetitors = useMemo(() => {
    if (!selectedChannelId || selectedChannelId === 'ALL') return competitors;
    return competitors.filter((c) => !c.channelId || c.channelId === selectedChannelId);
  }, [competitors, selectedChannelId]);

  const allNicheTags = useMemo(() => {
    const set = new Set<string>();
    for (const c of channelCompetitors) {
      for (const tag of c.nicheTags) set.add(tag);
    }
    return Array.from(set).sort();
  }, [channelCompetitors]);

  const visibleCompetitors = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return channelCompetitors.filter((item) => {
      if (nicheFilter !== 'ALL' && !item.nicheTags.includes(nicheFilter)) {
        return false;
      }
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        (item.handle ?? '').toLowerCase().includes(q) ||
        item.nicheTags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [channelCompetitors, nicheFilter, searchQuery]);

  const ourChannelAvgViews = useMemo(() => {
    const matching =
      selectedChannelId === 'ALL'
        ? channels
        : channels.filter((c) => c.id === selectedChannelId);
    const totalVideos = matching.reduce((s, c) => s + Math.max(1, c.videoCount), 0);
    const totalViews = matching.reduce((s, c) => s + c.viewCount, 0);
    return totalVideos > 0 ? Math.round(totalViews / totalVideos) : 50_000;
  }, [channels, selectedChannelId]);

  const summary = useMemo(() => {
    const totalTracked = channelCompetitors.length;
    const avgSubscribers =
      totalTracked > 0
        ? Math.round(
            channelCompetitors.reduce((s, c) => s + c.subscriberCount, 0) /
              totalTracked,
          )
        : 0;
    const avgCadence =
      totalTracked > 0
        ? Number(
            (
              channelCompetitors.reduce((s, c) => s + c.uploadCadencePerWeek, 0) /
              totalTracked
            ).toFixed(1),
          )
        : 0;
    const outlierVideos = channelCompetitors
      .flatMap((c) =>
        c.recentVideos.map((v) => ({
          ...v,
          competitorId: c.id,
          competitorTitle: c.title,
        })),
      )
      .sort((a, b) => b.viewsPerHour - a.viewsPerHour);

    return {
      totalTracked,
      avgSubscribers,
      avgCadence,
      peakVph: outlierVideos[0]?.viewsPerHour ?? 0,
      outlierVideos: outlierVideos.slice(0, 5),
    };
  }, [channelCompetitors]);

  const handleTrackSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorBanner(null);
    setStatusMessage(null);

    if (!ytChannelIdInput.trim() || ytChannelIdInput.trim().length < 3) {
      setErrorBanner('Competitor YouTube channel ID must be at least 3 characters.');
      return;
    }
    if (!titleInput.trim()) {
      setErrorBanner('Competitor channel title is required.');
      return;
    }

    const subs = Math.max(0, Number.parseInt(subsInput, 10) || 0);
    const cadence = Math.max(0, Number.parseFloat(cadenceInput) || 1);
    const tags = tagsInput
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);

    const payload: CreateCompetitorInput = {
      ...(selectedChannelId !== 'ALL' ? { channelId: selectedChannelId } : {}),
      youtubeChannelId: ytChannelIdInput.trim(),
      title: titleInput.trim(),
      ...(handleInput.trim() ? { handle: handleInput.trim() } : {}),
      nicheTags: tags,
      subscriberCount: subs,
      totalViews: subs * 45,
      videoCount: 40,
      uploadCadencePerWeek: cadence,
      recentVideos: [],
    };

    setIsBusy(true);
    try {
      await onTrackCompetitor?.(payload);
      const created: CompetitorCardView = {
        id: `comp-${Date.now()}`,
        ...(payload.channelId ? { channelId: payload.channelId } : {}),
        youtubeChannelId: payload.youtubeChannelId,
        title: payload.title,
        ...(payload.handle ? { handle: payload.handle } : {}),
        status: 'ACTIVE',
        nicheTags: tags,
        subscriberCount: subs,
        totalViews: payload.totalViews,
        videoCount: payload.videoCount,
        avgViewsPerVideo: Math.round(payload.totalViews / Math.max(1, payload.videoCount)),
        uploadCadencePerWeek: cadence,
        recentVideos: [],
        lastSyncedAt: new Date().toISOString(),
      };
      setCompetitors((prev) => [created, ...prev]);
      setYtChannelIdInput('');
      setTitleInput('');
      setHandleInput('');
      setTagsInput('');
      setShowAddForm(false);
      setStatusMessage(`Started tracking competitor "${created.title}".`);
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Failed to track competitor',
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handleSync = async (comp: CompetitorCardView) => {
    setErrorBanner(null);
    setStatusMessage(null);
    setIsBusy(true);
    try {
      await onSyncCompetitor?.(comp.id);
      setCompetitors((prev) =>
        prev.map((item) =>
          item.id === comp.id
            ? {
                ...item,
                subscriberCount: item.subscriberCount + 1200,
                lastSyncedAt: new Date().toISOString(),
              }
            : item,
        ),
      );
      setStatusMessage(`Synced latest snapshot for "${comp.title}".`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleRemove = async (comp: CompetitorCardView) => {
    setErrorBanner(null);
    setStatusMessage(null);
    setIsBusy(true);
    try {
      await onRemoveCompetitor?.(comp.id);
      setCompetitors((prev) => prev.filter((item) => item.id !== comp.id));
      setStatusMessage(`Stopped tracking "${comp.title}".`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleGapAnalysis = async () => {
    setIsBusy(true);
    try {
      const topOutlier = summary.outlierVideos[0];
      const result = onGenerateGapBrief
        ? await onGenerateGapBrief({
            channelId: selectedChannelId,
            competitors: channelCompetitors,
          })
        : topOutlier
          ? `Top breakout velocity is "${topOutlier.title}" by ${topOutlier.competitorTitle} (${topOutlier.viewsPerHour.toLocaleString('en-US')} views/hr). Target this niche angle with a deeper production code walkthrough.`
          : 'Add competitor channels with recent videos to uncover high-velocity topic gaps.';
      setGapBrief(result);
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-studio-bg-primary text-studio-text-primary">
      <TopNav />

      <main id="main-content" tabIndex={-1} className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center space-x-2 text-xs font-mono uppercase tracking-wider text-studio-accent-cyan">
              <Radar className="w-4 h-4" />
              <span>Niche Benchmarking &amp; Breakout Velocity</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">
              Competitor Tracker
            </h1>
            <p className="text-sm text-studio-text-secondary">
              Monitor competing channels, compare upload cadence and average views, and spot high-velocity breakout uploads early.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 self-start md:self-auto">
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void handleGapAnalysis()}
              className="inline-flex items-center space-x-2 px-4 py-2 rounded-lg bg-studio-accent-cyan text-studio-bg-primary text-xs font-semibold hover:opacity-90"
            >
              <Sparkles className="w-4 h-4" />
              <span>AI Breakout Gap Brief</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setShowAddForm((prev) => !prev);
                setErrorBanner(null);
              }}
              className="inline-flex items-center space-x-2 px-4 py-2 rounded-lg bg-studio-accent-red hover:bg-studio-accent-red-hover text-white text-sm font-semibold shadow-glow-red"
            >
              <Plus className="w-4 h-4" />
              <span>Track Competitor</span>
            </button>
          </div>
        </div>

        <section
          aria-label="Competitor Benchmark Summary"
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
        >
          <div className="glass-panel rounded-xl p-4 space-y-1">
            <span className="text-xs font-mono uppercase text-studio-text-muted">
              Tracked Competitors
            </span>
            <p className="text-2xl font-bold">
              {summary.totalTracked.toLocaleString('en-US')}
            </p>
          </div>
          <div className="glass-panel rounded-xl p-4 space-y-1">
            <span className="text-xs font-mono uppercase text-studio-text-muted flex items-center space-x-1">
              <Users className="w-3.5 h-3.5 text-studio-accent-cyan" />
              <span>Avg Competitor Subs</span>
            </span>
            <p className="text-2xl font-bold text-studio-accent-cyan">
              {summary.avgSubscribers.toLocaleString('en-US')}
            </p>
          </div>
          <div className="glass-panel rounded-xl p-4 space-y-1">
            <span className="text-xs font-mono uppercase text-studio-text-muted flex items-center space-x-1">
              <TrendingUp className="w-3.5 h-3.5 text-studio-accent-emerald" />
              <span>Avg Upload Cadence</span>
            </span>
            <p className="text-2xl font-bold text-studio-accent-emerald">
              {summary.avgCadence} / wk
            </p>
          </div>
          <div className="glass-panel rounded-xl p-4 space-y-1">
            <span className="text-xs font-mono uppercase text-studio-text-muted flex items-center space-x-1">
              <Flame className="w-3.5 h-3.5 text-studio-accent-amber" />
              <span>Peak Breakout Velocity</span>
            </span>
            <p className="text-2xl font-bold text-studio-accent-amber">
              {summary.peakVph.toLocaleString('en-US')} VPH
            </p>
          </div>
        </section>

        {errorBanner && (
          <div
            role="alert"
            className="p-3.5 rounded-xl bg-studio-accent-red/10 border border-studio-border-accent text-xs text-studio-accent-red font-medium"
          >
            {errorBanner}
          </div>
        )}

        {statusMessage && (
          <div
            role="status"
            className="p-3.5 rounded-xl bg-studio-accent-emerald/10 border border-studio-accent-emerald/40 text-xs text-studio-accent-emerald font-medium"
          >
            {statusMessage}
          </div>
        )}

        {gapBrief && (
          <div
            role="status"
            aria-label="Breakout Gap Brief"
            className="glass-panel rounded-xl p-4 border border-studio-accent-cyan/40 bg-studio-accent-cyan/5 text-sm flex items-start space-x-3"
          >
            <Sparkles className="w-4 h-4 text-studio-accent-cyan shrink-0 mt-0.5" />
            <p>{gapBrief}</p>
          </div>
        )}

        {showAddForm && (
          <form
            onSubmit={(e) => void handleTrackSubmit(e)}
            aria-label="Track Competitor Form"
            className="glass-panel rounded-xl p-5 space-y-4 border border-studio-border-medium"
          >
            <h2 className="text-sm font-semibold">Add Competitor Channel</h2>
            <div className="grid grid-cols-1 md:grid-cols-6 gap-4">
              <div className="space-y-1">
                <label className="text-xs font-medium text-studio-text-secondary block">
                  YouTube Channel ID
                </label>
                <input
                  type="text"
                  aria-label="Competitor YouTube channel ID"
                  value={ytChannelIdInput}
                  onChange={(e) => setYtChannelIdInput(e.target.value)}
                  placeholder="UC_..."
                  className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary"
                />
              </div>

              <div className="md:col-span-2 space-y-1">
                <label className="text-xs font-medium text-studio-text-secondary block">
                  Channel Title
                </label>
                <input
                  type="text"
                  aria-label="Competitor title"
                  value={titleInput}
                  onChange={(e) => setTitleInput(e.target.value)}
                  placeholder="e.g. Cloud Engineering Daily"
                  className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-studio-text-secondary block">
                  Handle
                </label>
                <input
                  type="text"
                  aria-label="Competitor handle"
                  value={handleInput}
                  onChange={(e) => setHandleInput(e.target.value)}
                  placeholder="@cloudeng"
                  className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-studio-text-secondary block">
                  Subscribers
                </label>
                <input
                  type="number"
                  aria-label="Competitor subscribers"
                  value={subsInput}
                  onChange={(e) => setSubsInput(e.target.value)}
                  min={0}
                  className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-studio-text-secondary block">
                  Uploads / Week
                </label>
                <input
                  type="number"
                  step="0.5"
                  aria-label="Competitor upload cadence"
                  value={cadenceInput}
                  onChange={(e) => setCadenceInput(e.target.value)}
                  min={0}
                  className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary"
                />
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div className="flex-1 space-y-1">
                <label className="text-xs font-medium text-studio-text-secondary block">
                  Niche Tags (comma separated)
                </label>
                <input
                  type="text"
                  aria-label="Competitor niche tags"
                  value={tagsInput}
                  onChange={(e) => setTagsInput(e.target.value)}
                  placeholder="redis, architecture, youtube-api"
                  className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary"
                />
              </div>

              <button
                type="submit"
                disabled={isBusy}
                className="px-4 py-2 rounded-lg bg-studio-accent-cyan text-studio-bg-primary text-sm font-semibold hover:opacity-90 disabled:opacity-50"
              >
                Save Competitor
              </button>
            </div>
          </form>
        )}

        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter competitor niche tag"
              value={nicheFilter}
              onChange={(e) => setNicheFilter(e.target.value)}
              className="px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-xs text-studio-text-primary"
            >
              <option value="ALL">All Niche Tags</option>
              {allNicheTags.map((tag) => (
                <option key={tag} value={tag}>
                  #{tag}
                </option>
              ))}
            </select>
          </div>

          <div className="relative w-full lg:w-72">
            <Search className="w-4 h-4 text-studio-text-muted absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search title, handle, tag..."
              aria-label="Search competitors"
              className="w-full pl-9 pr-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary placeholder:text-studio-text-muted focus:outline-none focus:border-studio-accent-cyan"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-8 grid grid-cols-1 md:grid-cols-2 gap-4">
            {visibleCompetitors.map((comp) => {
              const ratio =
                ourChannelAvgViews > 0
                  ? Number((comp.avgViewsPerVideo / ourChannelAvgViews).toFixed(2))
                  : 1;

              return (
                <article
                  key={comp.id}
                  aria-label={`Competitor ${comp.title}`}
                  className="glass-panel rounded-xl p-5 space-y-4 border border-studio-border-subtle"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h2 className="text-base font-bold text-studio-text-primary">
                        {comp.title}
                      </h2>
                      <p className="text-xs font-mono text-studio-text-muted">
                        {comp.handle ?? comp.youtubeChannelId}
                      </p>
                    </div>
                    <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-studio-surface-2 text-studio-accent-cyan">
                      {ratio}x vs channel avg
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-xs font-mono p-3 rounded-lg bg-studio-surface-2/60">
                    <div>
                      <span className="text-[10px] text-studio-text-muted block">
                        Subscribers
                      </span>
                      <span>{comp.subscriberCount.toLocaleString('en-US')}</span>
                    </div>
                    <div>
                      <span className="text-[10px] text-studio-text-muted block">
                        Avg Views
                      </span>
                      <span>{comp.avgViewsPerVideo.toLocaleString('en-US')}</span>
                    </div>
                    <div>
                      <span className="text-[10px] text-studio-text-muted block">
                        Cadence
                      </span>
                      <span>{comp.uploadCadencePerWeek}/wk</span>
                    </div>
                  </div>

                  {comp.nicheTags.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {comp.nicheTags.map((tag) => (
                        <span
                          key={tag}
                          className="text-[11px] px-2 py-0.5 rounded-full bg-studio-accent-cyan/10 text-studio-accent-cyan"
                        >
                          #{tag}
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-studio-border-subtle">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleSync(comp)}
                      className="inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-studio-surface-2 hover:bg-studio-accent-cyan/15 border border-studio-border-medium text-xs font-semibold text-studio-accent-cyan"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Sync Snapshot</span>
                    </button>

                    <button
                      type="button"
                      disabled={isBusy}
                      aria-label={`Remove ${comp.title}`}
                      onClick={() => void handleRemove(comp)}
                      className="p-1.5 rounded-lg bg-studio-surface-2 hover:bg-studio-accent-red/15 text-studio-text-muted hover:text-studio-accent-red border border-studio-border-medium"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>

          <aside
            aria-label="Breakout Outlier Uploads"
            className="lg:col-span-4 glass-panel rounded-xl p-5 space-y-4 border border-studio-border-medium"
          >
            <h2 className="text-sm font-semibold flex items-center space-x-2">
              <Flame className="w-4 h-4 text-studio-accent-amber" />
              <span>Breakout Velocity Feed</span>
            </h2>
            <div className="space-y-3">
              {summary.outlierVideos.map((vid) => (
                <div
                  key={vid.youtubeVideoId}
                  className="p-3 rounded-lg bg-studio-surface-2 border border-studio-border-subtle space-y-1"
                >
                  <div className="flex justify-between text-[11px] font-mono">
                    <span className="text-studio-accent-cyan">{vid.competitorTitle}</span>
                    <span className="text-studio-accent-amber font-bold">
                      {vid.viewsPerHour.toLocaleString('en-US')} VPH
                    </span>
                  </div>
                  <p className="text-xs font-semibold text-studio-text-primary">
                    {vid.title}
                  </p>
                  <p className="text-[11px] font-mono text-studio-text-muted">
                    {vid.views.toLocaleString('en-US')} views ·{' '}
                    {vid.likes.toLocaleString('en-US')} likes
                  </p>
                </div>
              ))}
            </div>
          </aside>
        </div>
      </main>
    </div>
  );
};
