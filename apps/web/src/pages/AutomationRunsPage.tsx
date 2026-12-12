import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Clock,
  RefreshCw,
  Search,
  Terminal,
  Workflow,
  XCircle,
} from 'lucide-react';
import { TopNav } from '../components/layout/TopNav';

export type ExecutionStatusView =
  | 'SUCCEEDED'
  | 'FAILED'
  | 'RUNNING'
  | 'WAITING'
  | 'CANCELED';

export interface ExecutionNodeStepView {
  nodeName: string;
  status: 'SUCCEEDED' | 'FAILED' | 'RUNNING' | 'SKIPPED';
  executionTimeMs?: number;
  itemsOut?: number;
  errorMessage?: string;
}

export interface ExecutionRunItemView {
  id: string;
  workflowName: string;
  n8nWorkflowId: string;
  n8nExecutionId: string;
  retriedFromExecutionId?: string;
  retryCount?: number;
  status: ExecutionStatusView;
  mode: string;
  startedAt: string;
  durationMs?: number;
  summary?: string;
  errorMessage?: string;
  nodeLogs: ExecutionNodeStepView[];
}

export const DEFAULT_DEMO_EXECUTION_RUNS: readonly ExecutionRunItemView[] = [
  {
    id: 'run-demo-101',
    workflowName: 'Auto-Tweet New Video with AI Summary',
    n8nWorkflowId: 'n8n-wf-101',
    n8nExecutionId: 'exec-5104',
    status: 'SUCCEEDED',
    mode: 'webhook',
    startedAt: '2026-12-06T12:10:00.000Z',
    durationMs: 1420,
    summary: 'Auto-Tweet New Video with AI Summary: SUCCEEDED (4 node step(s))',
    nodeLogs: [
      { nodeName: 'YT Video Published Webhook', status: 'SUCCEEDED', executionTimeMs: 12, itemsOut: 1 },
      { nodeName: 'Filter Published Event', status: 'SUCCEEDED', executionTimeMs: 4, itemsOut: 1 },
      { nodeName: 'Generate Social Hook via YT Studio', status: 'SUCCEEDED', executionTimeMs: 890, itemsOut: 1 },
      { nodeName: 'Publish Announcement to X', status: 'SUCCEEDED', executionTimeMs: 514, itemsOut: 1 },
    ],
  },
  {
    id: 'run-demo-102',
    workflowName: 'Slack Alert & Reply Draft on Flagged Comment',
    n8nWorkflowId: 'n8n-wf-102',
    n8nExecutionId: 'exec-5103',
    status: 'FAILED',
    mode: 'trigger',
    startedAt: '2026-12-06T11:48:00.000Z',
    durationMs: 640,
    summary: 'Slack Alert & Reply Draft on Flagged Comment: FAILED (2 node step(s))',
    errorMessage: 'Slack webhook rate limit exceeded (429); secret token redacted',
    nodeLogs: [
      { nodeName: 'YT Comment Flagged Webhook', status: 'SUCCEEDED', executionTimeMs: 15, itemsOut: 1 },
      {
        nodeName: 'Alert Moderation Team in Slack',
        status: 'FAILED',
        executionTimeMs: 625,
        errorMessage: 'Slack webhook rate limit exceeded (429); secret token redacted',
      },
    ],
  },
];

export interface AutomationRunsPageProps {
  initialRuns?: readonly ExecutionRunItemView[];
  onRefreshSync?: () => Promise<ExecutionRunItemView[]>;
  onRetryExecution?: (runId: string) => Promise<ExecutionRunItemView | void>;
}

const STATUS_BADGES: Record<ExecutionStatusView, string> = {
  SUCCEEDED:
    'bg-studio-accent-emerald/10 text-studio-accent-emerald border-studio-accent-emerald/30',
  FAILED: 'bg-studio-accent-red/10 text-studio-accent-red border-studio-accent-red/30',
  RUNNING: 'bg-studio-accent-cyan/10 text-studio-accent-cyan border-studio-accent-cyan/30',
  WAITING: 'bg-studio-accent-amber/10 text-studio-accent-amber border-studio-accent-amber/30',
  CANCELED: 'bg-studio-surface-2 text-studio-text-muted border-studio-border-subtle',
};

export const AutomationRunsPage: React.FC<AutomationRunsPageProps> = ({
  initialRuns = DEFAULT_DEMO_EXECUTION_RUNS,
  onRefreshSync,
  onRetryExecution,
}) => {
  const [runs, setRuns] = useState<readonly ExecutionRunItemView[]>(initialRuns);
  const [statusFilter, setStatusFilter] = useState<'ALL' | ExecutionStatusView>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedRunId, setSelectedRunId] = useState<string>(initialRuns[0]?.id ?? '');
  const [isSyncing, setIsSyncing] = useState(false);
  const [retryingRunId, setRetryingRunId] = useState<string | null>(null);

  const filteredRuns = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return runs.filter((run) => {
      if (statusFilter !== 'ALL' && run.status !== statusFilter) return false;
      if (!q) return true;
      return (
        run.workflowName.toLowerCase().includes(q) ||
        run.n8nExecutionId.toLowerCase().includes(q) ||
        (run.errorMessage ?? '').toLowerCase().includes(q)
      );
    });
  }, [runs, statusFilter, searchQuery]);

  const activeRun =
    filteredRuns.find((r) => r.id === selectedRunId) ?? filteredRuns[0] ?? null;

  const totalCount = runs.length;
  const succeededCount = runs.filter((r) => r.status === 'SUCCEEDED').length;
  const failedCount = runs.filter((r) => r.status === 'FAILED').length;
  const avgDurationMs = useMemo(() => {
    const durs = runs
      .map((r) => r.durationMs)
      .filter((v): v is number => typeof v === 'number');
    return durs.length > 0
      ? Math.round(durs.reduce((sum, v) => sum + v, 0) / durs.length)
      : 0;
  }, [runs]);

  const handleSyncClick = async () => {
    setIsSyncing(true);
    try {
      if (onRefreshSync) {
        const refreshed = await onRefreshSync();
        setRuns(refreshed);
        if (refreshed[0]) {
          setSelectedRunId(refreshed[0].id);
        }
      }
    } finally {
      setIsSyncing(false);
    }
  };

  const handleRetryClick = async (runId: string) => {
    if (!onRetryExecution) return;
    setRetryingRunId(runId);
    try {
      const retried = await onRetryExecution(runId);
      if (retried) {
        setRuns((prev) => [retried, ...prev]);
        setSelectedRunId(retried.id);
      }
    } finally {
      setRetryingRunId(null);
    }
  };

  return (
    <div className="min-h-screen bg-studio-base text-studio-text-primary antialiased">
      <TopNav />

      <main id="main-content" tabIndex={-1} className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center space-x-2 text-xs font-mono uppercase tracking-wider text-studio-accent-cyan">
              <Workflow className="w-4 h-4" />
              <span>n8n Execution Observability</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">
              Automation Run History &amp; Logs
            </h1>
            <p className="text-sm text-studio-text-secondary">
              Inspect workspace-scoped n8n workflow executions, node latency breakdowns, and scrubbed error diagnostics.
            </p>
          </div>

          <button
            type="button"
            onClick={handleSyncClick}
            disabled={isSyncing}
            className="inline-flex items-center space-x-2 px-4 py-2 rounded-lg bg-studio-surface-2 hover:bg-studio-surface-1 border border-studio-border-medium text-sm font-medium text-studio-text-primary transition-colors disabled:opacity-60"
          >
            <RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin' : ''}`} />
            <span>{isSyncing ? 'Syncing Runs...' : 'Sync n8n Executions'}</span>
          </button>
        </div>

        {/* Summary Metrics */}
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-4" aria-label="Execution Metrics">
          <div className="glass-panel rounded-xl p-4 space-y-1">
            <span className="text-xs text-studio-text-secondary uppercase tracking-wider">
              Total Runs
            </span>
            <p className="text-2xl font-bold font-mono tabular-nums">{totalCount}</p>
          </div>
          <div className="glass-panel rounded-xl p-4 space-y-1">
            <span className="text-xs text-studio-accent-emerald uppercase tracking-wider">
              Succeeded
            </span>
            <p className="text-2xl font-bold font-mono tabular-nums text-studio-accent-emerald">
              {succeededCount}
            </p>
          </div>
          <div className="glass-panel rounded-xl p-4 space-y-1">
            <span className="text-xs text-studio-accent-red uppercase tracking-wider">
              Failed
            </span>
            <p className="text-2xl font-bold font-mono tabular-nums text-studio-accent-red">
              {failedCount}
            </p>
          </div>
          <div className="glass-panel rounded-xl p-4 space-y-1">
            <span className="text-xs text-studio-text-secondary uppercase tracking-wider">
              Avg Duration
            </span>
            <p className="text-2xl font-bold font-mono tabular-nums">{avgDurationMs} ms</p>
          </div>
        </section>

        {/* Filters */}
        <section className="glass-panel rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Status Filter">
            {(['ALL', 'SUCCEEDED', 'FAILED', 'RUNNING'] as const).map((status) => (
              <button
                key={status}
                type="button"
                onClick={() => setStatusFilter(status)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                  statusFilter === status
                    ? 'bg-studio-accent-red/15 text-studio-accent-red border-studio-border-accent'
                    : 'bg-studio-surface-2 text-studio-text-secondary border-studio-border-subtle hover:text-studio-text-primary'
                }`}
              >
                {status}
              </button>
            ))}
          </div>

          <div className="relative w-full md:w-72">
            <Search className="w-4 h-4 text-studio-text-muted absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter workflow or execution ID..."
              aria-label="Filter runs"
              className="w-full pl-9 pr-3 py-1.5 rounded-lg bg-studio-surface-2 border border-studio-border-subtle text-sm text-studio-text-primary placeholder:text-studio-text-muted focus:outline-none focus:border-studio-border-medium"
            />
          </div>
        </section>

        {/* Split Table + Node Step Log Inspector */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 glass-panel rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-studio-border-subtle flex items-center justify-between">
              <h2 className="text-sm font-semibold">Recent Executions ({filteredRuns.length})</h2>
              <Activity className="w-4 h-4 text-studio-accent-cyan" />
            </div>

            {filteredRuns.length === 0 ? (
              <div className="p-8 text-center text-sm text-studio-text-muted">
                No workflow executions match the current filter.
              </div>
            ) : (
              <ul className="divide-y divide-studio-border-subtle">
                {filteredRuns.map((run) => {
                  const selected = activeRun?.id === run.id;
                  return (
                    <li key={run.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedRunId(run.id)}
                        className={`w-full text-left px-4 py-3.5 transition-colors flex items-start justify-between gap-4 ${
                          selected
                            ? 'bg-studio-surface-2/80 border-l-2 border-studio-accent-red'
                            : 'hover:bg-studio-surface-1/60'
                        }`}
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="font-medium text-sm text-studio-text-primary truncate">
                            {run.workflowName}
                          </div>
                          <div className="flex items-center space-x-2 text-xs font-mono text-studio-text-muted">
                            <span>#{run.n8nExecutionId}</span>
                            <span>•</span>
                            <span>{run.mode}</span>
                            {run.durationMs !== undefined && (
                              <>
                                <span>•</span>
                                <span>{run.durationMs} ms</span>
                              </>
                            )}
                          </div>
                        </div>
                        <span
                          className={`shrink-0 px-2 py-0.5 rounded text-[11px] font-mono border ${
                            STATUS_BADGES[run.status]
                          }`}
                        >
                          {run.status}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div
            className="lg:col-span-5 glass-panel rounded-xl p-5 space-y-4"
            aria-label="Execution Step Logs"
          >
            <div className="flex items-center space-x-2 border-b border-studio-border-subtle pb-3">
              <Terminal className="w-4 h-4 text-studio-accent-cyan" />
              <h2 className="text-sm font-semibold">Node Execution Trace</h2>
            </div>

            {!activeRun ? (
              <p className="text-sm text-studio-text-muted">Select an execution to inspect logs.</p>
            ) : (
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="text-xs font-mono text-studio-text-muted">
                      Execution #{activeRun.n8nExecutionId}
                      {activeRun.retryCount !== undefined && activeRun.retryCount > 0 && (
                        <span className="ml-2 text-studio-accent-amber">
                          (Retry #{activeRun.retryCount})
                        </span>
                      )}
                    </div>
                    <div className="font-semibold text-base">{activeRun.workflowName}</div>
                  </div>

                  {activeRun.status === 'FAILED' && onRetryExecution && (
                    <button
                      type="button"
                      onClick={() => void handleRetryClick(activeRun.id)}
                      disabled={retryingRunId === activeRun.id}
                      className="shrink-0 inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-studio-accent-red/15 hover:bg-studio-accent-red/25 border border-studio-border-accent text-xs font-semibold text-studio-accent-red transition-colors disabled:opacity-60"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${
                          retryingRunId === activeRun.id ? 'animate-spin' : ''
                        }`}
                      />
                      <span>
                        {retryingRunId === activeRun.id ? 'Retrying...' : 'Retry Execution'}
                      </span>
                    </button>
                  )}
                </div>

                {activeRun.errorMessage && (
                  <div className="p-3 rounded-lg bg-studio-accent-red/10 border border-studio-accent-red/30 text-xs text-studio-accent-red flex items-start space-x-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{activeRun.errorMessage}</span>
                  </div>
                )}

                <ol className="space-y-2.5">
                  {activeRun.nodeLogs.map((node, idx) => (
                    <li
                      key={`${node.nodeName}-${idx}`}
                      className="p-3 rounded-lg bg-studio-surface-2/60 border border-studio-border-subtle space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center space-x-2 min-w-0">
                          {node.status === 'SUCCEEDED' ? (
                            <CheckCircle2 className="w-4 h-4 text-studio-accent-emerald shrink-0" />
                          ) : node.status === 'FAILED' ? (
                            <XCircle className="w-4 h-4 text-studio-accent-red shrink-0" />
                          ) : (
                            <Clock className="w-4 h-4 text-studio-accent-amber shrink-0" />
                          )}
                          <span className="text-sm font-medium truncate">{node.nodeName}</span>
                        </div>
                        {node.executionTimeMs !== undefined && (
                          <span className="text-xs font-mono text-studio-text-muted shrink-0">
                            {node.executionTimeMs} ms
                          </span>
                        )}
                      </div>
                      {node.errorMessage && (
                        <p className="text-xs text-studio-accent-red font-mono pl-6">
                          {node.errorMessage}
                        </p>
                      )}
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </div>
        </section>
      </main>
    </div>
  );
};
