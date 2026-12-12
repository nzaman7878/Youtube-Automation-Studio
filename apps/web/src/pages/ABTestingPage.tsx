import React, { useMemo, useState } from 'react';
import {
  ABTestStatus,
  ABTestType,
  evaluateABTestSignificance,
  type ABTestVariant,
  type CreateABTestInput,
} from '@yt-studio/shared';
import {
  Award,
  FlaskConical,
  Play,
  Plus,
  RefreshCw,
  Search,
  Trophy,
} from 'lucide-react';
import { TopNav } from '../components/layout/TopNav';
import { useChannelStore } from '../stores/channel.store';

export interface ABTestViewItem {
  id: string;
  channelId: string;
  channelTitle?: string;
  videoId: string;
  videoTitle: string;
  testType: ABTestType;
  status: ABTestStatus;
  variants: ABTestVariant[];
  rotationIntervalHours: number;
  confidenceThresholdPercent: number;
  winnerVariantId?: string;
  currentVariantIndex: number;
}

export interface ABTestVideoOption {
  id: string;
  channelId: string;
  title: string;
}

export const DEFAULT_AB_TEST_VIDEOS: readonly ABTestVideoOption[] = [
  {
    id: 'vid-ana-1',
    channelId: 'ch-demo-1',
    title: 'YouTube Quota Circuit Breaker Architecture',
  },
  {
    id: 'vid-ana-2',
    channelId: 'ch-demo-1',
    title: 'Resumable Chunked Upload Guide 2026',
  },
  {
    id: 'vid-ana-3',
    channelId: 'ch-demo-2',
    title: '60s n8n HMAC Webhook Signing Tip',
  },
];

export const DEFAULT_DEMO_AB_TESTS: readonly ABTestViewItem[] = [
  {
    id: 'ab-1',
    channelId: 'ch-demo-1',
    channelTitle: 'Creator Lab Main',
    videoId: 'vid-ana-1',
    videoTitle: 'YouTube Quota Circuit Breaker Architecture',
    testType: ABTestType.TITLE_AND_THUMBNAIL,
    status: ABTestStatus.RUNNING,
    rotationIntervalHours: 24,
    confidenceThresholdPercent: 95,
    currentVariantIndex: 1,
    variants: [
      {
        id: 'var-a1',
        label: 'Variant A (Control)',
        title: 'YouTube Quota Circuit Breaker Architecture',
        thumbnailUrl: 'https://cdn.ytstudio.local/ab/breaker-v1.png',
        impressions: 12_000,
        clicks: 600,
        ctrPercent: 5.0,
        watchTimeMinutes: 4200,
        isActive: false,
      },
      {
        id: 'var-b1',
        label: 'Variant B (Outcome Hook)',
        title: 'Why YouTube Apps Hit Quota Limits (and How Redis Fixes It)',
        thumbnailUrl: 'https://cdn.ytstudio.local/ab/breaker-v2.png',
        impressions: 12_000,
        clicks: 840,
        ctrPercent: 7.0,
        watchTimeMinutes: 5900,
        isActive: true,
      },
    ],
  },
  {
    id: 'ab-2',
    channelId: 'ch-demo-2',
    channelTitle: 'Creator Lab Shorts',
    videoId: 'vid-ana-3',
    videoTitle: '60s n8n HMAC Webhook Signing Tip',
    testType: ABTestType.TITLE,
    status: ABTestStatus.CONCLUDED,
    rotationIntervalHours: 12,
    confidenceThresholdPercent: 95,
    currentVariantIndex: 1,
    winnerVariantId: 'var-b2',
    variants: [
      {
        id: 'var-a2',
        label: 'Variant A',
        title: '60s n8n HMAC Webhook Signing Tip',
        impressions: 8_000,
        clicks: 440,
        ctrPercent: 5.5,
        watchTimeMinutes: 610,
        isActive: false,
      },
      {
        id: 'var-b2',
        label: 'Variant B',
        title: 'Stop Spoofed n8n Webhooks in 60 Seconds',
        impressions: 8_000,
        clicks: 656,
        ctrPercent: 8.2,
        watchTimeMinutes: 940,
        isActive: true,
      },
    ],
  },
];

export interface ABTestingPageProps {
  initialTests?: readonly ABTestViewItem[];
  targetVideos?: readonly ABTestVideoOption[];
  onCreateTest?: (input: CreateABTestInput) => Promise<void> | void;
  onStartTest?: (testId: string) => Promise<void> | void;
  onRotateVariant?: (testId: string) => Promise<void> | void;
  onConcludeTest?: (
    testId: string,
    winnerVariantId: string,
  ) => Promise<void> | void;
}

export const ABTestingPage: React.FC<ABTestingPageProps> = ({
  initialTests = DEFAULT_DEMO_AB_TESTS,
  targetVideos = DEFAULT_AB_TEST_VIDEOS,
  onCreateTest,
  onStartTest,
  onRotateVariant,
  onConcludeTest,
}) => {
  const { selectedChannelId } = useChannelStore();
  const [tests, setTests] = useState<ABTestViewItem[]>([...initialTests]);
  const [statusFilter, setStatusFilter] = useState<'ALL' | ABTestStatus>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [showCreateForm, setShowCreateForm] = useState(false);

  const [testType, setTestType] = useState<ABTestType>(ABTestType.TITLE);
  const [formVideoId, setFormVideoId] = useState<string>(
    targetVideos[0]?.id ?? 'vid-ana-1',
  );
  const [rotationHours, setRotationHours] = useState('24');
  const [variantATitle, setVariantATitle] = useState('');
  const [variantAThumb, setVariantAThumb] = useState(
    'https://cdn.ytstudio.local/ab/thumb-a.png',
  );
  const [variantBTitle, setVariantBTitle] = useState('');
  const [variantBThumb, setVariantBThumb] = useState(
    'https://cdn.ytstudio.local/ab/thumb-b.png',
  );

  const [isBusy, setIsBusy] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const channelTests = useMemo(() => {
    if (!selectedChannelId || selectedChannelId === 'ALL') return tests;
    return tests.filter((t) => t.channelId === selectedChannelId);
  }, [tests, selectedChannelId]);

  const channelVideos = useMemo(() => {
    if (!selectedChannelId || selectedChannelId === 'ALL') return [...targetVideos];
    const filtered = targetVideos.filter((v) => v.channelId === selectedChannelId);
    return filtered.length > 0 ? filtered : [...targetVideos];
  }, [targetVideos, selectedChannelId]);

  const visibleTests = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return channelTests.filter((item) => {
      if (statusFilter !== 'ALL' && item.status !== statusFilter) return false;
      if (!q) return true;
      return (
        item.videoTitle.toLowerCase().includes(q) ||
        item.variants.some((v) => (v.title ?? '').toLowerCase().includes(q))
      );
    });
  }, [channelTests, statusFilter, searchQuery]);

  const summary = useMemo(() => {
    let running = 0;
    let concluded = 0;
    let maxCtr = 0;
    for (const item of channelTests) {
      if (item.status === ABTestStatus.RUNNING) running += 1;
      if (item.status === ABTestStatus.CONCLUDED) concluded += 1;
      for (const v of item.variants) {
        if (v.ctrPercent > maxCtr) maxCtr = v.ctrPercent;
      }
    }
    return {
      total: channelTests.length,
      running,
      concluded,
      bestCtr: maxCtr,
    };
  }, [channelTests]);

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorBanner(null);
    setStatusMessage(null);

    const needsTitle =
      testType === ABTestType.TITLE ||
      testType === ABTestType.TITLE_AND_THUMBNAIL;
    const needsThumb =
      testType === ABTestType.THUMBNAIL ||
      testType === ABTestType.TITLE_AND_THUMBNAIL;

    if (needsTitle && (!variantATitle.trim() || !variantBTitle.trim())) {
      setErrorBanner('Both Variant A and Variant B require titles for this experiment type.');
      return;
    }
    if (needsThumb && (!variantAThumb.trim() || !variantBThumb.trim())) {
      setErrorBanner('Both Variant A and Variant B require thumbnail URLs.');
      return;
    }

    const video =
      targetVideos.find((v) => v.id === formVideoId) ??
      channelVideos[0] ??
      targetVideos[0];
    const activeChannel =
      video?.channelId ??
      (selectedChannelId !== 'ALL' ? selectedChannelId : 'ch-demo-1');
    const parsedRotation = Math.max(1, Number.parseInt(rotationHours, 10) || 24);

    const payload: CreateABTestInput = {
      channelId: activeChannel,
      videoId: video?.id ?? formVideoId,
      testType,
      rotationIntervalHours: parsedRotation,
      confidenceThresholdPercent: 95,
      variants: [
        {
          label: 'Variant A (Control)',
          ...(needsTitle ? { title: variantATitle.trim() } : {}),
          ...(needsThumb ? { thumbnailUrl: variantAThumb.trim() } : {}),
          impressions: 0,
          clicks: 0,
          watchTimeMinutes: 0,
        },
        {
          label: 'Variant B (Challenger)',
          ...(needsTitle ? { title: variantBTitle.trim() } : {}),
          ...(needsThumb ? { thumbnailUrl: variantBThumb.trim() } : {}),
          impressions: 0,
          clicks: 0,
          watchTimeMinutes: 0,
        },
      ],
    };

    setIsBusy(true);
    try {
      await onCreateTest?.(payload);
      const id = `ab-${Date.now()}`;
      const newItem: ABTestViewItem = {
        id,
        channelId: activeChannel,
        videoId: payload.videoId,
        videoTitle: video?.title ?? payload.videoId,
        testType: payload.testType,
        status: ABTestStatus.DRAFT,
        rotationIntervalHours: parsedRotation,
        confidenceThresholdPercent: 95,
        currentVariantIndex: 0,
        variants: payload.variants.map((v, idx) => ({
          id: `${id}-var-${idx}`,
          label: v.label,
          title: v.title,
          thumbnailUrl: v.thumbnailUrl,
          impressions: 0,
          clicks: 0,
          ctrPercent: 0,
          watchTimeMinutes: 0,
          isActive: idx === 0,
        })),
      };

      setTests((prev) => [newItem, ...prev]);
      setVariantATitle('');
      setVariantBTitle('');
      setShowCreateForm(false);
      setStatusMessage(`Created ${testType} experiment for "${newItem.videoTitle}".`);
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Failed to create A/B test',
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handleStart = async (test: ABTestViewItem) => {
    setErrorBanner(null);
    setStatusMessage(null);
    setIsBusy(true);
    try {
      await onStartTest?.(test.id);
      setTests((prev) =>
        prev.map((t) =>
          t.id === test.id ? { ...t, status: ABTestStatus.RUNNING } : t,
        ),
      );
      setStatusMessage(`Started experiment on "${test.videoTitle}".`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleRotate = async (test: ABTestViewItem) => {
    setErrorBanner(null);
    setStatusMessage(null);
    setIsBusy(true);
    try {
      await onRotateVariant?.(test.id);
      const nextIdx = (test.currentVariantIndex + 1) % test.variants.length;
      setTests((prev) =>
        prev.map((t) =>
          t.id === test.id
            ? {
                ...t,
                currentVariantIndex: nextIdx,
                variants: t.variants.map((v, i) => ({
                  ...v,
                  isActive: i === nextIdx,
                })),
              }
            : t,
        ),
      );
      const activeLabel = test.variants[nextIdx]?.label ?? `Variant ${nextIdx + 1}`;
      setStatusMessage(`Rotated active variant to "${activeLabel}".`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleConclude = async (test: ABTestViewItem, winnerId: string) => {
    setErrorBanner(null);
    setStatusMessage(null);
    setIsBusy(true);
    try {
      await onConcludeTest?.(test.id, winnerId);
      setTests((prev) =>
        prev.map((t) =>
          t.id === test.id
            ? {
                ...t,
                status: ABTestStatus.CONCLUDED,
                winnerVariantId: winnerId,
                variants: t.variants.map((v) => ({
                  ...v,
                  isActive: v.id === winnerId,
                })),
              }
            : t,
        ),
      );
      const winnerLabel =
        test.variants.find((v) => v.id === winnerId)?.label ?? winnerId;
      setStatusMessage(
        `Concluded experiment: "${winnerLabel}" promoted as winner for "${test.videoTitle}".`,
      );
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
              <FlaskConical className="w-4 h-4" />
              <span>CTR &amp; Packaging Experiments</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">
              Title &amp; Thumbnail A/B Testing
            </h1>
            <p className="text-sm text-studio-text-secondary">
              Run controlled headline and thumbnail rotations, track statistical confidence, and lock winning variants to YouTube.
            </p>
          </div>

          <button
            type="button"
            onClick={() => {
              setShowCreateForm((prev) => !prev);
              setErrorBanner(null);
            }}
            className="inline-flex items-center space-x-2 px-4 py-2 rounded-lg bg-studio-accent-red hover:bg-studio-accent-red-hover text-white text-sm font-semibold shadow-glow-red self-start md:self-auto"
          >
            <Plus className="w-4 h-4" />
            <span>New Experiment</span>
          </button>
        </div>

        <section
          aria-label="A/B Experiments Summary"
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
        >
          <div className="glass-panel rounded-xl p-4 space-y-1">
            <span className="text-xs font-mono uppercase text-studio-text-muted">
              Total Experiments
            </span>
            <p className="text-2xl font-bold">
              {summary.total.toLocaleString('en-US')}
            </p>
          </div>
          <div className="glass-panel rounded-xl p-4 space-y-1">
            <span className="text-xs font-mono uppercase text-studio-text-muted">
              Active Running Tests
            </span>
            <p className="text-2xl font-bold text-studio-accent-cyan">
              {summary.running.toLocaleString('en-US')}
            </p>
          </div>
          <div className="glass-panel rounded-xl p-4 space-y-1">
            <span className="text-xs font-mono uppercase text-studio-text-muted">
              Concluded Winners
            </span>
            <p className="text-2xl font-bold text-studio-accent-emerald">
              {summary.concluded.toLocaleString('en-US')}
            </p>
          </div>
          <div className="glass-panel rounded-xl p-4 space-y-1">
            <span className="text-xs font-mono uppercase text-studio-text-muted">
              Peak Variant CTR
            </span>
            <p className="text-2xl font-bold text-studio-accent-amber">
              {summary.bestCtr.toFixed(1)}%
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

        {showCreateForm && (
          <form
            onSubmit={(e) => void handleCreateSubmit(e)}
            aria-label="Create A/B Experiment Form"
            className="glass-panel rounded-xl p-5 space-y-4 border border-studio-border-medium"
          >
            <h2 className="text-sm font-semibold">Launch New Title / Thumbnail Test</h2>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="space-y-1">
                <label className="text-xs font-medium text-studio-text-secondary block">
                  Experiment Type
                </label>
                <select
                  aria-label="Experiment type"
                  value={testType}
                  onChange={(e) => setTestType(e.target.value as ABTestType)}
                  className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary"
                >
                  <option value={ABTestType.TITLE}>TITLE</option>
                  <option value={ABTestType.THUMBNAIL}>THUMBNAIL</option>
                  <option value={ABTestType.TITLE_AND_THUMBNAIL}>
                    TITLE_AND_THUMBNAIL
                  </option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-studio-text-secondary block">
                  Target Video
                </label>
                <select
                  aria-label="Target experiment video"
                  value={formVideoId}
                  onChange={(e) => setFormVideoId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary"
                >
                  {channelVideos.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.title}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-studio-text-secondary block">
                  Rotation Interval (hours)
                </label>
                <input
                  type="number"
                  aria-label="Rotation interval hours"
                  value={rotationHours}
                  onChange={(e) => setRotationHours(e.target.value)}
                  min={1}
                  max={168}
                  className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2 p-3 rounded-lg bg-studio-surface-2/60 border border-studio-border-subtle">
                <span className="text-xs font-semibold text-studio-accent-cyan">
                  Variant A (Control)
                </span>
                {testType !== ABTestType.THUMBNAIL && (
                  <input
                    type="text"
                    aria-label="Variant A title"
                    value={variantATitle}
                    onChange={(e) => setVariantATitle(e.target.value)}
                    placeholder="Variant A headline..."
                    className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary"
                  />
                )}
                {testType !== ABTestType.TITLE && (
                  <input
                    type="url"
                    aria-label="Variant A thumbnail URL"
                    value={variantAThumb}
                    onChange={(e) => setVariantAThumb(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-xs font-mono text-studio-text-primary"
                  />
                )}
              </div>

              <div className="space-y-2 p-3 rounded-lg bg-studio-surface-2/60 border border-studio-border-subtle">
                <span className="text-xs font-semibold text-studio-accent-amber">
                  Variant B (Challenger)
                </span>
                {testType !== ABTestType.THUMBNAIL && (
                  <input
                    type="text"
                    aria-label="Variant B title"
                    value={variantBTitle}
                    onChange={(e) => setVariantBTitle(e.target.value)}
                    placeholder="Variant B headline..."
                    className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary"
                  />
                )}
                {testType !== ABTestType.TITLE && (
                  <input
                    type="url"
                    aria-label="Variant B thumbnail URL"
                    value={variantBThumb}
                    onChange={(e) => setVariantBThumb(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-xs font-mono text-studio-text-primary"
                  />
                )}
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={isBusy}
                className="px-4 py-2 rounded-lg bg-studio-accent-cyan text-studio-bg-primary text-sm font-semibold hover:opacity-90 disabled:opacity-50"
              >
                Save Experiment
              </button>
            </div>
          </form>
        )}

        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div
            className="flex flex-wrap items-center gap-2"
            role="tablist"
            aria-label="Experiment status filter"
          >
            {(['ALL', ABTestStatus.RUNNING, ABTestStatus.DRAFT, ABTestStatus.CONCLUDED] as const).map(
              (st) => (
                <button
                  key={st}
                  type="button"
                  role="tab"
                  aria-selected={statusFilter === st}
                  onClick={() => setStatusFilter(st)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                    statusFilter === st
                      ? 'bg-studio-accent-cyan/15 text-studio-accent-cyan border-studio-accent-cyan/50'
                      : 'bg-studio-surface-2 text-studio-text-secondary border-studio-border-subtle hover:text-studio-text-primary'
                  }`}
                >
                  {st}
                </button>
              ),
            )}
          </div>

          <div className="relative w-full lg:w-72">
            <Search className="w-4 h-4 text-studio-text-muted absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search video or variant title..."
              aria-label="Search experiments"
              className="w-full pl-9 pr-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary placeholder:text-studio-text-muted focus:outline-none focus:border-studio-accent-cyan"
            />
          </div>
        </div>

        <div className="space-y-4">
          {visibleTests.map((test) => {
            const significance = evaluateABTestSignificance(
              test.variants,
              test.confidenceThresholdPercent,
            );
            const recommendedWinnerId =
              test.winnerVariantId ?? significance.leadingVariantId ?? test.variants[0]?.id ?? '';

            return (
              <article
                key={test.id}
                aria-label={`Experiment for ${test.videoTitle}`}
                className="glass-panel rounded-xl p-5 space-y-4 border border-studio-border-subtle"
              >
                <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-mono uppercase px-2 py-0.5 rounded bg-studio-surface-2 text-studio-accent-cyan">
                        {test.status}
                      </span>
                      <span className="text-xs font-mono uppercase px-2 py-0.5 rounded bg-studio-surface-2 text-studio-accent-amber">
                        {test.testType}
                      </span>
                      <span className="text-xs font-mono text-studio-text-muted">
                        Every {test.rotationIntervalHours}h
                      </span>
                    </div>
                    <h2 className="text-base font-bold text-studio-text-primary">
                      {test.videoTitle}
                    </h2>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center space-x-1 text-xs font-mono px-2.5 py-1 rounded-lg border ${
                        significance.isStatisticallySignificant
                          ? 'bg-studio-accent-emerald/15 text-studio-accent-emerald border-studio-accent-emerald/40'
                          : 'bg-studio-surface-2 text-studio-text-secondary border-studio-border-subtle'
                      }`}
                    >
                      <Award className="w-3.5 h-3.5" />
                      <span>
                        {significance.confidencePercent}% Confidence (+{significance.liftPercent}% lift)
                      </span>
                    </span>

                    {test.status === ABTestStatus.DRAFT && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleStart(test)}
                        className="inline-flex items-center space-x-1 px-3 py-1.5 rounded-lg bg-studio-accent-emerald text-studio-bg-primary text-xs font-semibold"
                      >
                        <Play className="w-3.5 h-3.5" />
                        <span>Start Experiment</span>
                      </button>
                    )}

                    {test.status === ABTestStatus.RUNNING && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleRotate(test)}
                        className="inline-flex items-center space-x-1 px-3 py-1.5 rounded-lg bg-studio-surface-2 hover:bg-studio-accent-cyan/15 border border-studio-border-medium text-xs font-semibold text-studio-accent-cyan"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Rotate Active Variant</span>
                      </button>
                    )}

                    {test.status !== ABTestStatus.CONCLUDED && recommendedWinnerId && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleConclude(test, recommendedWinnerId)}
                        className="inline-flex items-center space-x-1 px-3 py-1.5 rounded-lg bg-studio-accent-amber/15 hover:bg-studio-accent-amber/25 border border-studio-accent-amber/40 text-xs font-semibold text-studio-accent-amber"
                      >
                        <Trophy className="w-3.5 h-3.5" />
                        <span>Declare Winner &amp; Apply</span>
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {test.variants.map((variant) => {
                    const isWinner = test.winnerVariantId === variant.id;
                    return (
                      <div
                        key={variant.id}
                        className={`p-4 rounded-xl border space-y-2 ${
                          isWinner
                            ? 'bg-studio-accent-emerald/10 border-studio-accent-emerald/50'
                            : variant.isActive
                              ? 'bg-studio-accent-cyan/5 border-studio-accent-cyan/50'
                              : 'bg-studio-surface-2/60 border-studio-border-subtle'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-studio-text-primary">
                            {variant.label}
                          </span>
                          <div className="flex items-center gap-1.5">
                            {variant.isActive && (
                              <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-studio-accent-cyan/15 text-studio-accent-cyan">
                                Live Active
                              </span>
                            )}
                            {isWinner && (
                              <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-studio-accent-emerald/20 text-studio-accent-emerald">
                                Winner
                              </span>
                            )}
                          </div>
                        </div>

                        {variant.title && (
                          <p className="text-sm font-medium text-studio-text-primary">
                            {variant.title}
                          </p>
                        )}
                        {variant.thumbnailUrl && (
                          <p className="text-[11px] font-mono text-studio-text-muted truncate">
                            {variant.thumbnailUrl}
                          </p>
                        )}

                        <div className="grid grid-cols-3 gap-2 pt-2 border-t border-studio-border-subtle text-xs font-mono">
                          <div>
                            <span className="text-[10px] text-studio-text-muted block">
                              Impressions
                            </span>
                            <span>{variant.impressions.toLocaleString('en-US')}</span>
                          </div>
                          <div>
                            <span className="text-[10px] text-studio-text-muted block">
                              Clicks
                            </span>
                            <span>{variant.clicks.toLocaleString('en-US')}</span>
                          </div>
                          <div>
                            <span className="text-[10px] text-studio-text-muted block">
                              CTR %
                            </span>
                            <span className="text-studio-accent-emerald font-bold">
                              {variant.ctrPercent.toFixed(1)}%
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </article>
            );
          })}
        </div>
      </main>
    </div>
  );
};
