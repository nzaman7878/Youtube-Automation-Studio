import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AgentType,
  AuditAction,
  AuditTarget,
  PrivacyStatus,
  SubscriptionTier,
  VideoPipelineStatus,
  type DashboardOverview,
} from '@yt-studio/shared';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  Columns3,
  Cpu,
  Layers,
  LayoutDashboard,
  PlusCircle,
  RefreshCw,
  ShieldCheck,
  Tv,
  Users,
  Workflow,
} from 'lucide-react';
import { TopNav } from '../components/layout/TopNav';
import { StudioStatSkeleton } from '../components/ui';
import { useChannelStore } from '../stores/channel.store';

export const DEFAULT_DEMO_DASHBOARD_OVERVIEW: DashboardOverview = {
  workspace: {
    id: 'ws-demo-1',
    name: 'Creator Lab Studio',
    slug: 'creator-lab-studio',
    tier: SubscriptionTier.PRO,
  },
  channels: {
    total: 2,
    active: 2,
    defaultChannelId: 'ch-demo-1',
    totalSubscribers: 184200,
    totalViews: 14820400,
    items: [
      {
        id: 'ch-demo-1',
        youtubeChannelId: 'UCdemoMainChannel01',
        title: 'Creator Lab Main',
        subscriberCount: 142000,
        viewCount: 11900000,
        videoCount: 164,
        syncStatus: 'IDLE',
        isDefault: true,
        isActive: true,
      },
      {
        id: 'ch-demo-2',
        youtubeChannelId: 'UCdemoShortsChan02',
        title: 'Creator Lab Shorts',
        subscriberCount: 42200,
        viewCount: 2920400,
        videoCount: 89,
        syncStatus: 'IDLE',
        isDefault: false,
        isActive: true,
      },
    ],
  },
  pipeline: {
    totalVideos: 24,
    byStage: {
      [VideoPipelineStatus.IDEA]: 6,
      [VideoPipelineStatus.RESEARCH]: 4,
      [VideoPipelineStatus.SCRIPTING]: 3,
      [VideoPipelineStatus.ASSET_PREPARATION]: 2,
      [VideoPipelineStatus.SEO_REVIEW]: 2,
      [VideoPipelineStatus.SCHEDULED]: 3,
      [VideoPipelineStatus.PUBLISHED]: 3,
      [VideoPipelineStatus.FAILED]: 1,
    },
  },
  upcomingSchedules: [
    {
      videoId: 'vid-sched-1',
      channelId: 'ch-demo-1',
      title: 'TypeScript 5.8 Architecture Patterns for AI Agents',
      publishAt: '2026-12-08T16:00:00.000Z',
      privacyStatus: PrivacyStatus.PRIVATE,
    },
    {
      videoId: 'vid-sched-2',
      channelId: 'ch-demo-2',
      title: '60-Second n8n Webhook Signing Security Check',
      publishAt: '2026-12-09T14:30:00.000Z',
      privacyStatus: PrivacyStatus.PRIVATE,
    },
  ],
  quota: {
    datePst: '2026-12-06',
    nextResetAt: '2026-12-07T08:00:00.000Z',
    usedUnits: 2150,
    dailyQuotaLimit: 10000,
    reservedUploadQuota: 6000,
    remainingGeneralUnits: 1850,
    remainingUploadUnits: 6000,
    percentUsed: 21.5,
    circuitBreakerPercent: 85,
    circuitBreakerOpen: false,
  },
  ai: {
    totalRuns: 42,
    awaitingApprovalCount: 2,
    completedCount: 38,
    failedCount: 2,
    pendingApprovals: [
      {
        runId: 'run-hitl-1',
        agentType: AgentType.SEO,
        stage: VideoPipelineStatus.SEO_REVIEW,
        createdAt: '2026-12-06T12:15:00.000Z',
      },
      {
        runId: 'run-hitl-2',
        agentType: AgentType.REPLY_DRAFTING,
        stage: VideoPipelineStatus.PUBLISHED,
        createdAt: '2026-12-06T11:40:00.000Z',
      },
    ],
  },
  automation: {
    activeWorkflows: 4,
    totalExecutions: 36,
    succeededExecutions: 34,
    failedExecutions: 2,
    runningExecutions: 0,
    dlqPendingCount: 1,
    recentExecutions: [
      {
        id: 'exec-log-1',
        workflowName: 'Auto-Tweet New Video with AI Summary',
        n8nExecutionId: 'exec-5104',
        status: 'SUCCEEDED',
        startedAt: '2026-12-06T12:10:00.000Z',
        durationMs: 1420,
      },
      {
        id: 'exec-log-2',
        workflowName: 'Slack Alert & Reply Draft on Flagged Comment',
        n8nExecutionId: 'exec-5103',
        status: 'FAILED',
        startedAt: '2026-12-06T11:48:00.000Z',
        durationMs: 640,
      },
    ],
  },
  recentActivity: [
    {
      id: 'act-1',
      action: AuditAction.APPROVE,
      targetType: AuditTarget.VIDEO,
      targetId: 'vid-sched-1',
      createdAt: '2026-12-06T12:30:00.000Z',
    },
    {
      id: 'act-2',
      action: AuditAction.UPDATE,
      targetType: AuditTarget.WORKFLOW,
      targetId: 'wf-auto-tweet',
      createdAt: '2026-12-06T11:55:00.000Z',
    },
  ],
  generatedAt: '2026-12-06T12:35:00.000Z',
};

const PIPELINE_STAGE_LABELS: ReadonlyArray<{
  stage: VideoPipelineStatus;
  label: string;
  barClass: string;
}> = [
  { stage: VideoPipelineStatus.IDEA, label: 'Idea', barClass: 'bg-studio-text-secondary' },
  { stage: VideoPipelineStatus.RESEARCH, label: 'Research', barClass: 'bg-studio-accent-cyan' },
  { stage: VideoPipelineStatus.SCRIPTING, label: 'Scripting', barClass: 'bg-studio-accent-cyan' },
  { stage: VideoPipelineStatus.ASSET_PREPARATION, label: 'Assets', barClass: 'bg-studio-accent-amber' },
  { stage: VideoPipelineStatus.SEO_REVIEW, label: 'SEO Review', barClass: 'bg-studio-accent-amber' },
  { stage: VideoPipelineStatus.SCHEDULED, label: 'Scheduled', barClass: 'bg-studio-accent-emerald' },
  { stage: VideoPipelineStatus.PUBLISHED, label: 'Published', barClass: 'bg-studio-accent-emerald' },
  { stage: VideoPipelineStatus.FAILED, label: 'Failed', barClass: 'bg-studio-accent-red' },
];

export interface DashboardOverviewPageProps {
  initialOverview?: DashboardOverview;
  isLoading?: boolean;
  onRefreshOverview?: (channelId?: string) => Promise<DashboardOverview | void>;
  onApproveRun?: (runId: string) => Promise<void> | void;
}

export const DashboardOverviewPage: React.FC<DashboardOverviewPageProps> = ({
  initialOverview = DEFAULT_DEMO_DASHBOARD_OVERVIEW,
  isLoading = false,
  onRefreshOverview,
  onApproveRun,
}) => {
  const [overview, setOverview] = useState<DashboardOverview>(initialOverview);
  const {
    channels: storeChannels,
    selectedChannelId,
    selectChannel,
    setChannels,
  } = useChannelStore();
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [approvedRunIds, setApprovedRunIds] = useState<readonly string[]>([]);

  const isCustomInitialOverview = initialOverview !== DEFAULT_DEMO_DASHBOARD_OVERVIEW;

  useEffect(() => {
    if (isCustomInitialOverview) {
      setChannels(initialOverview.channels.items);
    }
  }, [initialOverview.channels.items, isCustomInitialOverview, setChannels]);

  const effectiveChannels = isCustomInitialOverview
    ? overview.channels.items
    : storeChannels;

  const visibleChannels = useMemo(() => {
    if (selectedChannelId === 'ALL') return effectiveChannels;
    return effectiveChannels.filter((ch) => ch.id === selectedChannelId);
  }, [effectiveChannels, selectedChannelId]);

  const visibleSubscribers = useMemo(
    () => visibleChannels.reduce((sum, ch) => sum + ch.subscriberCount, 0),
    [visibleChannels],
  );

  const visibleViews = useMemo(
    () => visibleChannels.reduce((sum, ch) => sum + ch.viewCount, 0),
    [visibleChannels],
  );

  const visibleSchedules = useMemo(() => {
    if (selectedChannelId === 'ALL') return overview.upcomingSchedules;
    return overview.upcomingSchedules.filter((s) => s.channelId === selectedChannelId);
  }, [overview.upcomingSchedules, selectedChannelId]);

  const pendingApprovals = useMemo(
    () => overview.ai.pendingApprovals.filter((a) => !approvedRunIds.includes(a.runId)),
    [overview.ai.pendingApprovals, approvedRunIds],
  );

  const handleRefreshClick = async () => {
    setIsRefreshing(true);
    try {
      if (onRefreshOverview) {
        const next = await onRefreshOverview(
          selectedChannelId === 'ALL' ? undefined : selectedChannelId,
        );
        if (next) setOverview(next);
      }
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleChannelChange = async (nextChannelId: string) => {
    selectChannel(nextChannelId);
    if (onRefreshOverview) {
      setIsRefreshing(true);
      try {
        const next = await onRefreshOverview(
          nextChannelId === 'ALL' ? undefined : nextChannelId,
        );
        if (next) setOverview(next);
      } finally {
        setIsRefreshing(false);
      }
    }
  };

  const handleApproveClick = async (runId: string) => {
    if (!onApproveRun) return;
    await onApproveRun(runId);
    setApprovedRunIds((prev) => [...prev, runId]);
  };

  const maxStageCount = Math.max(
    1,
    ...PIPELINE_STAGE_LABELS.map(({ stage }) => overview.pipeline.byStage[stage] ?? 0),
  );

  return (
    <div className="min-h-screen bg-studio-base text-studio-text-primary antialiased">
      <TopNav />

      <main id="main-content" tabIndex={-1} className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        {/* Header Bar */}
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center space-x-2 text-xs font-mono uppercase tracking-wider text-studio-accent-cyan">
              <LayoutDashboard className="w-4 h-4" />
              <span>Workspace Operations Overview</span>
              <span className="px-2 py-0.5 rounded bg-studio-surface-2 border border-studio-border-subtle text-studio-text-secondary">
                {overview.workspace.tier}
              </span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">
              {overview.workspace.name} — Dashboard Overview
            </h1>
            <p className="text-sm text-studio-text-secondary">
              Unified channel growth, video production stages, PST quota reserves, HITL agent queues, and n8n workflow reliability.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Link
              to="/pipeline"
              className="inline-flex items-center space-x-1.5 px-3 py-2 rounded-lg bg-studio-accent-amber/10 hover:bg-studio-accent-amber/20 border border-studio-accent-amber/30 text-xs font-semibold text-studio-accent-amber transition-colors"
            >
              <Columns3 className="w-3.5 h-3.5" />
              <span>Pipeline Board</span>
            </Link>
            <Link
              to="/channels/onboarding"
              className="inline-flex items-center space-x-1.5 px-3 py-2 rounded-lg bg-studio-accent-cyan/10 hover:bg-studio-accent-cyan/20 border border-studio-accent-cyan/30 text-xs font-semibold text-studio-accent-cyan transition-colors"
            >
              <PlusCircle className="w-3.5 h-3.5" />
              <span>Connect Channel</span>
            </Link>

            <select
              aria-label="Channel Scope"
              value={selectedChannelId}
              onChange={(e) => void handleChannelChange(e.target.value)}
              className="px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary focus:outline-none focus:border-studio-accent-cyan"
            >
              <option value="ALL">All Channels ({effectiveChannels.length})</option>
              {effectiveChannels.map((ch) => (
                <option key={ch.id} value={ch.id}>
                  {ch.title}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => void handleRefreshClick()}
              disabled={isRefreshing}
              className="inline-flex items-center space-x-2 px-4 py-2 rounded-lg bg-studio-surface-2 hover:bg-studio-surface-1 border border-studio-border-medium text-sm font-medium text-studio-text-primary transition-colors disabled:opacity-60"
            >
              <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin' : ''}`} />
              <span>{isRefreshing ? 'Refreshing...' : 'Refresh Overview'}</span>
            </button>
          </div>
        </div>

        {/* Top KPI Cards */}
        {isLoading || isRefreshing ? (
          <StudioStatSkeleton label="Loading Dashboard KPIs" />
        ) : (
          <section
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 motion-enter"
            aria-label="Dashboard KPIs"
          >
          <div className="glass-panel rounded-xl p-4 space-y-1.5">
            <div className="flex items-center justify-between text-xs text-studio-text-secondary uppercase tracking-wider">
              <span>Channel Audience</span>
              <Users className="w-4 h-4 text-studio-accent-cyan" />
            </div>
            <p className="text-2xl font-bold font-mono tabular-nums">
              {visibleSubscribers.toLocaleString('en-US')}
            </p>
            <p className="text-xs text-studio-text-muted">
              {visibleViews.toLocaleString('en-US')} total views · {visibleChannels.length} channel(s)
            </p>
          </div>

          <div className="glass-panel rounded-xl p-4 space-y-1.5">
            <div className="flex items-center justify-between text-xs text-studio-text-secondary uppercase tracking-wider">
              <span>Content Pipeline</span>
              <Layers className="w-4 h-4 text-studio-accent-emerald" />
            </div>
            <p className="text-2xl font-bold font-mono tabular-nums">
              {overview.pipeline.totalVideos} Videos
            </p>
            <p className="text-xs text-studio-text-muted">
              {overview.pipeline.byStage[VideoPipelineStatus.SCHEDULED] ?? 0} scheduled ·{' '}
              {overview.pipeline.byStage[VideoPipelineStatus.PUBLISHED] ?? 0} published
            </p>
          </div>

          <div className="glass-panel rounded-xl p-4 space-y-1.5">
            <div className="flex items-center justify-between text-xs text-studio-text-secondary uppercase tracking-wider">
              <span>YouTube PST Quota</span>
              <Activity className="w-4 h-4 text-studio-accent-amber" />
            </div>
            <p className="text-2xl font-bold font-mono tabular-nums">
              {overview.quota.percentUsed}% Used
            </p>
            <p
              className={`text-xs font-mono ${
                overview.quota.circuitBreakerOpen
                  ? 'text-studio-accent-red'
                  : 'text-studio-accent-emerald'
              }`}
            >
              {overview.quota.circuitBreakerOpen
                ? 'CIRCUIT BREAKER OPEN'
                : `${overview.quota.remainingUploadUnits.toLocaleString('en-US')} upload units reserved`}
            </p>
          </div>

          <div className="glass-panel rounded-xl p-4 space-y-1.5">
            <div className="flex items-center justify-between text-xs text-studio-text-secondary uppercase tracking-wider">
              <span>Agents &amp; n8n Ops</span>
              <Cpu className="w-4 h-4 text-studio-accent-red" />
            </div>
            <p className="text-2xl font-bold font-mono tabular-nums">
              {pendingApprovals.length} Approvals
            </p>
            <p className="text-xs text-studio-text-muted">
              {overview.automation.activeWorkflows} active workflows ·{' '}
              {overview.automation.dlqPendingCount} DLQ pending
            </p>
          </div>
        </section>
        )}

        {/* Middle Grid: Pipeline Stages + Quota Posture */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div
            className="lg:col-span-7 glass-panel rounded-xl p-5 space-y-4"
            aria-label="Content Pipeline"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center space-x-2">
                <Tv className="w-4 h-4 text-studio-accent-cyan" />
                <h2 className="text-sm font-semibold">Content Pipeline Stage Distribution</h2>
              </div>
              <span className="text-xs font-mono text-studio-text-muted">
                {overview.pipeline.totalVideos} tracked items
              </span>
            </div>

            <div className="space-y-2.5">
              {PIPELINE_STAGE_LABELS.map(({ stage, label, barClass }) => {
                const count = overview.pipeline.byStage[stage] ?? 0;
                const widthPct = Math.max(count > 0 ? 8 : 0, Math.round((count / maxStageCount) * 100));
                return (
                  <div key={stage} className="grid grid-cols-12 items-center gap-3 text-xs">
                    <span className="col-span-3 font-medium text-studio-text-secondary truncate">
                      {label}
                    </span>
                    <div className="col-span-7 h-2 rounded-full bg-studio-surface-2 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${barClass}`}
                        style={{ width: `${widthPct}%` }}
                      />
                    </div>
                    <span className="col-span-2 text-right font-mono font-semibold tabular-nums">
                      {count}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          <div
            className="lg:col-span-5 glass-panel rounded-xl p-5 space-y-4"
            aria-label="Quota & Reliability"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center space-x-2">
                <ShieldCheck className="w-4 h-4 text-studio-accent-emerald" />
                <h2 className="text-sm font-semibold">Quota Reserve &amp; Safety Guardrails</h2>
              </div>
              <span className="text-xs font-mono text-studio-text-muted">
                PST {overview.quota.datePst}
              </span>
            </div>

            <div className="space-y-2">
              <div className="flex justify-between text-xs font-mono">
                <span>
                  {overview.quota.usedUnits.toLocaleString('en-US')} /{' '}
                  {overview.quota.dailyQuotaLimit.toLocaleString('en-US')} units
                </span>
                <span>Threshold {overview.quota.circuitBreakerPercent}%</span>
              </div>
              <div className="w-full h-3 rounded-full bg-studio-surface-2 border border-studio-border-subtle overflow-hidden relative">
                <div
                  className="h-full bg-gradient-to-r from-studio-accent-emerald via-studio-accent-amber to-studio-accent-red rounded-full"
                  style={{ width: `${Math.min(100, overview.quota.percentUsed)}%` }}
                />
                <div
                  className="absolute top-0 bottom-0 w-0.5 bg-red-400"
                  style={{ left: `${overview.quota.circuitBreakerPercent}%` }}
                />
              </div>
              <div className="grid grid-cols-2 gap-2 pt-2 text-xs">
                <div className="p-2.5 rounded-lg bg-studio-surface-2 border border-studio-border-subtle">
                  <span className="text-studio-text-muted block">General Headroom</span>
                  <span className="font-mono font-semibold">
                    {overview.quota.remainingGeneralUnits.toLocaleString('en-US')} units
                  </span>
                </div>
                <div className="p-2.5 rounded-lg bg-studio-surface-2 border border-studio-border-subtle">
                  <span className="text-studio-text-muted block">Upload Protected</span>
                  <span className="font-mono font-semibold text-studio-accent-emerald">
                    {overview.quota.remainingUploadUnits.toLocaleString('en-US')} units
                  </span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Bottom Operational Queues Grid */}
        <section className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Upcoming Scheduled Releases */}
          <div className="glass-panel rounded-xl p-5 space-y-3" aria-label="Upcoming Schedules">
            <div className="flex items-center justify-between">
              <div className="flex items-center space-x-2">
                <CalendarClock className="w-4 h-4 text-studio-accent-cyan" />
                <h2 className="text-sm font-semibold">Upcoming Scheduled Publishes</h2>
              </div>
              <span className="text-xs font-mono text-studio-text-muted">
                {visibleSchedules.length}
              </span>
            </div>

            {visibleSchedules.length === 0 ? (
              <p className="text-xs text-studio-text-muted py-4">
                No videos scheduled for the selected channel scope.
              </p>
            ) : (
              <ul className="space-y-2.5">
                {visibleSchedules.map((item) => (
                  <li
                    key={item.videoId}
                    className="p-3 rounded-lg bg-studio-surface-2/70 border border-studio-border-subtle space-y-1"
                  >
                    <p className="text-sm font-medium truncate">{item.title}</p>
                    <div className="flex items-center justify-between text-xs font-mono text-studio-text-muted">
                      <span>{new Date(item.publishAt).toISOString().slice(0, 16).replace('T', ' ')} UTC</span>
                      <span className="uppercase">{item.privacyStatus}</span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Pending Human-in-the-Loop Approvals */}
          <div className="glass-panel rounded-xl p-5 space-y-3" aria-label="Pending Approvals">
            <div className="flex items-center justify-between">
              <div className="flex items-center space-x-2">
                <AlertTriangle className="w-4 h-4 text-studio-accent-amber" />
                <h2 className="text-sm font-semibold">Pending AI HITL Approvals</h2>
              </div>
              <span className="text-xs font-mono text-studio-accent-amber">
                {pendingApprovals.length} awaiting
              </span>
            </div>

            {pendingApprovals.length === 0 ? (
              <div className="py-4 flex items-center space-x-2 text-xs text-studio-accent-emerald">
                <CheckCircle2 className="w-4 h-4" />
                <span>All AI approval gates are cleared.</span>
              </div>
            ) : (
              <ul className="space-y-2.5">
                {pendingApprovals.map((item) => (
                  <li
                    key={item.runId}
                    className="p-3 rounded-lg bg-studio-surface-2/70 border border-studio-border-subtle flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-mono text-studio-accent-cyan truncate">
                        {item.agentType}
                      </p>
                      <p className="text-[11px] text-studio-text-muted font-mono truncate">
                        Run #{item.runId} {item.stage ? `· ${item.stage}` : ''}
                      </p>
                    </div>
                    {onApproveRun && (
                      <button
                        type="button"
                        onClick={() => void handleApproveClick(item.runId)}
                        className="shrink-0 px-2.5 py-1 rounded bg-studio-accent-emerald/15 hover:bg-studio-accent-emerald/25 border border-studio-accent-emerald/30 text-[11px] font-semibold text-studio-accent-emerald transition-colors"
                      >
                        Approve
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* n8n Automation & Audit Snapshot */}
          <div className="glass-panel rounded-xl p-5 space-y-3" aria-label="Automation Health">
            <div className="flex items-center justify-between">
              <div className="flex items-center space-x-2">
                <Workflow className="w-4 h-4 text-studio-accent-red" />
                <h2 className="text-sm font-semibold">Recent n8n Executions</h2>
              </div>
              <Link
                to="/automation/runs"
                className="inline-flex items-center space-x-1 text-xs font-medium text-studio-accent-cyan hover:underline"
              >
                <span>Inspect All</span>
                <ArrowRight className="w-3 h-3" />
              </Link>
            </div>

            {overview.automation.recentExecutions.length === 0 ? (
              <p className="text-xs text-studio-text-muted py-4">
                No recent workflow executions recorded.
              </p>
            ) : (
              <ul className="space-y-2">
                {overview.automation.recentExecutions.map((exec) => (
                  <li
                    key={exec.id}
                    className="p-2.5 rounded-lg bg-studio-surface-2/70 border border-studio-border-subtle flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-medium truncate">{exec.workflowName}</p>
                      <p className="text-[11px] font-mono text-studio-text-muted">
                        #{exec.n8nExecutionId}
                        {exec.durationMs !== undefined ? ` · ${exec.durationMs} ms` : ''}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 px-2 py-0.5 rounded text-[10px] font-mono border ${
                        exec.status === 'SUCCEEDED'
                          ? 'bg-studio-accent-emerald/10 text-studio-accent-emerald border-studio-accent-emerald/30'
                          : exec.status === 'FAILED'
                            ? 'bg-studio-accent-red/10 text-studio-accent-red border-studio-accent-red/30'
                            : 'bg-studio-accent-cyan/10 text-studio-accent-cyan border-studio-accent-cyan/30'
                      }`}
                    >
                      {exec.status}
                    </span>
                  </li>
                ))}
              </ul>
            )}

            {overview.recentActivity.length > 0 && (
              <div className="pt-2 border-t border-studio-border-subtle space-y-1.5" aria-label="Recent Activity">
                <div className="text-[11px] uppercase tracking-wider text-studio-text-muted font-semibold">
                  Recent Audit Events
                </div>
                {overview.recentActivity.slice(0, 3).map((act) => (
                  <div
                    key={act.id}
                    className="flex items-center justify-between text-[11px] font-mono text-studio-text-secondary"
                  >
                    <span>
                      {act.action} · {act.targetType}
                    </span>
                    <span className="text-studio-text-muted truncate max-w-[120px]">
                      {act.targetId}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </main>
    </div>
  );
};
