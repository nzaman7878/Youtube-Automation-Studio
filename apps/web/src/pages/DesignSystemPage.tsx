import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  Cpu,
  Layers,
  Palette,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Zap,
} from 'lucide-react';
import { TopNav } from '../components/layout/TopNav';
import {
  QuotaMeterWidget,
  StudioBadge,
  StudioButton,
  studioButtonClasses,
  StudioCard,
  StudioCardHeader,
  StudioDataTable,
  StudioEmptyState,
  StudioFeedbackBanner,
  StudioInput,
  StudioPageHeader,
  StudioSelect,
  StudioStatCard,
  StudioStatSkeleton,
  TelemetryLogPanel,
  type StudioDataColumn,
  type TelemetryLogEntry,
} from '../components/ui';
import {
  STITCH_IMPORTED_SCREENS,
  STUDIO_OBSIDIAN_TOKENS,
} from '../stitch/stitch-manifest';

interface SampleWorkflowRow {
  id: string;
  name: string;
  code: string;
  status: 'Healthy' | 'Rate Limited' | 'Auth Error';
  model: string;
  nextRun: string;
}

const SAMPLE_WORKFLOWS: readonly SampleWorkflowRow[] = [
  {
    id: 'wf-1',
    name: 'CineVortex Auto-Shorts #4',
    code: 'WF_ID: 8829-CVX',
    status: 'Healthy',
    model: 'Gemini 2.5 Flash',
    nextRun: 'In 42s',
  },
  {
    id: 'wf-2',
    name: 'DocuPulse Translation & TTS',
    code: 'WF_ID: 4410-DPC',
    status: 'Rate Limited',
    model: 'GPT-4o + ElevenLabs',
    nextRun: 'In 14m',
  },
  {
    id: 'wf-3',
    name: 'ApexGaming Highlights Sync',
    code: 'WF_ID: 7731-APX',
    status: 'Auth Error',
    model: 'Gemini 2.5 Pro',
    nextRun: 'Paused',
  },
];

const INITIAL_LOGS: readonly TelemetryLogEntry[] = [
  {
    id: 'log-1',
    timestamp: '14:22:01',
    severity: 'INFO',
    message: 'Initialized Studio Obsidian component kit from Stitch export.',
  },
  {
    id: 'log-2',
    timestamp: '14:22:05',
    severity: 'SUCCESS',
    message: 'Metadata tags generated & SEO score 98/100.',
  },
  {
    id: 'log-3',
    timestamp: '14:22:08',
    severity: 'WARN',
    message: 'YouTube API quota approaching 85% circuit breaker threshold.',
  },
];

export const DesignSystemPage: React.FC = () => {
  const [sampleInput, setSampleInput] = useState('');
  const [sampleTone, setSampleTone] = useState('cyan');
  const [quotaUsed, setQuotaUsed] = useState(8540);
  const [logs, setLogs] = useState<TelemetryLogEntry[]>([...INITIAL_LOGS]);
  const [simulateLoading, setSimulateLoading] = useState(false);
  const [simulateEmpty, setSimulateEmpty] = useState(false);
  const [isButtonBusy, setIsButtonBusy] = useState(false);
  const [toastFeedback, setToastFeedback] = useState<string | null>(null);

  const columns: StudioDataColumn<SampleWorkflowRow>[] = [
    {
      key: 'name',
      header: 'Workflow ID & Name',
      render: (row) => (
        <div className="flex flex-col">
          <span className="font-mono text-xs font-semibold text-studio-text-primary">
            {row.name}
          </span>
          <span className="text-[11px] font-mono text-studio-text-muted">
            {row.code}
          </span>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Pipeline Status',
      render: (row) => {
        const tone =
          row.status === 'Healthy'
            ? 'emerald'
            : row.status === 'Rate Limited'
              ? 'amber'
              : 'crimson';
        return (
          <StudioBadge tone={tone} pulseDot={row.status !== 'Auth Error'}>
            {row.status}
          </StudioBadge>
        );
      },
    },
    {
      key: 'model',
      header: 'AI Model',
      render: (row) => <StudioBadge tone="cyan">{row.model}</StudioBadge>,
    },
    {
      key: 'nextRun',
      header: 'Next Run',
      align: 'right',
      render: (row) => (
        <span className="font-mono text-xs tabular-nums text-studio-text-secondary">
          {row.nextRun}
        </span>
      ),
    },
  ];

  const appendLog = (severity: TelemetryLogEntry['severity'], message: string) => {
    setLogs((prev) => [
      {
        id: `log-${Date.now()}`,
        timestamp: '14:25:00',
        severity,
        message,
      },
      ...prev,
    ]);
  };

  return (
    <div className="min-h-screen bg-studio-base text-studio-text-primary">
      <TopNav />

      <main id="main-content" tabIndex={-1} className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
        <StudioPageHeader
          eyebrow="Stitch Design Import & Component Kit"
          eyebrowIcon={<Palette className="w-4 h-4" />}
          title="Studio Obsidian Component Library"
          description="Reusable React primitives extracted from Google Stitch Command Center exports and aligned with DESIGN.md tokens."
          actions={
            <Link
              to="/"
              className={studioButtonClasses({ variant: 'secondary', size: 'sm' })}
            >
              Back to Command Center
            </Link>
          }
        />

        {/* Imported Stitch Screen Manifest */}
        <section aria-label="Imported Stitch Screens" className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {STITCH_IMPORTED_SCREENS.map((screen) => (
            <StudioCard key={screen.id} variant="obsidian" accent="cyan" className="p-5 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-xs font-mono uppercase text-studio-accent-cyan">
                    Stitch Project {screen.projectId}
                  </p>
                  <h2 className="text-base font-semibold text-studio-text-primary">
                    {screen.title}
                  </h2>
                </div>
                <StudioBadge tone="emerald" pulseDot>
                  {screen.deviceType}
                </StudioBadge>
              </div>
              <p className="text-xs font-mono text-studio-text-muted">
                HTML Snapshot: {screen.sourceHtmlPath}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {screen.importedComponents.map((name) => (
                  <StudioBadge key={name} tone="neutral">
                    {name}
                  </StudioBadge>
                ))}
              </div>
            </StudioCard>
          ))}

          <StudioCard variant="obsidian" accent="crimson" className="p-5 space-y-3">
            <h2 className="text-base font-semibold text-studio-text-primary">
              Obsidian Token Swatches
            </h2>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs font-mono">
              {Object.entries(STUDIO_OBSIDIAN_TOKENS.colors).map(([token, hex]) => (
                <div
                  key={token}
                  className="p-2 rounded-lg bg-studio-surface-2 border border-studio-border-subtle flex items-center gap-2"
                >
                  <span
                    aria-hidden="true"
                    className="w-4 h-4 rounded border border-studio-border-medium shrink-0"
                    style={{ backgroundColor: hex }}
                  />
                  <div className="min-w-0">
                    <p className="text-[11px] text-studio-text-primary truncate">{token}</p>
                    <p className="text-[10px] text-studio-text-muted">{hex}</p>
                  </div>
                </div>
              ))}
            </div>
          </StudioCard>
        </section>

        {/* Stat Cards Grid */}
        {simulateLoading ? (
          <StudioStatSkeleton label="Loading Studio KPI Metrics" />
        ) : (
          <section aria-label="KPI Stat Cards Showcase" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 motion-enter">
          <StudioStatCard
            label="Active Workflows"
            value={24}
            delta="+3 today"
            deltaTone="emerald"
            accent="crimson"
            icon={<Zap className="w-4 h-4 text-studio-accent-red" />}
          />
          <StudioStatCard
            label="API Quota Consumption"
            value="85.4%"
            delta="Near limit"
            deltaTone="amber"
            accent="amber"
            icon={<Activity className="w-4 h-4 text-studio-accent-amber" />}
          />
          <StudioStatCard
            label="AI Inference Latency"
            value="118ms"
            delta="Optimal"
            deltaTone="emerald"
            accent="cyan"
            icon={<Cpu className="w-4 h-4 text-studio-accent-cyan" />}
          />
          <StudioStatCard
            label="Videos Published (24h)"
            value={1420}
            delta="99.8% success"
            deltaTone="emerald"
            accent="emerald"
            icon={<ShieldCheck className="w-4 h-4 text-studio-accent-emerald" />}
          />
          </section>
        )}

        {/* Quota Widget */}
        <QuotaMeterWidget usedUnits={quotaUsed} dailyLimit={10000} />

        {/* Split Table & Telemetry */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <StudioCard variant="obsidian" className="lg:col-span-2">
            <StudioCardHeader
              icon={<Layers className="w-4 h-4 text-studio-accent-red" />}
              title="Active Automation Workflows"
              actions={<StudioBadge tone="cyan">3 Sample Pipelines</StudioBadge>}
            />
            <StudioDataTable
              ariaLabel="Sample Stitch Workflow Table"
              columns={columns}
              rows={simulateEmpty ? [] : SAMPLE_WORKFLOWS}
              isLoading={simulateLoading}
              emptyTitle="No Active Automation Pipelines"
              emptyMessage="Connect a YouTube channel or deploy a template workflow to start automating uploads."
              emptyActionLabel="Restore Sample Rows"
              onEmptyAction={() => setSimulateEmpty(false)}
              getRowKey={(row) => row.id}
            />
          </StudioCard>

          <TelemetryLogPanel
            entries={logs}
            isLoading={simulateLoading}
            quickActions={[
              {
                label: 'Force Sync',
                icon: <RefreshCw className="w-3.5 h-3.5 text-studio-accent-cyan" />,
                onClick: () => appendLog('INFO', 'Manual workspace sync triggered.'),
              },
              {
                label: 'Reset Quota',
                icon: <Trash2 className="w-3.5 h-3.5 text-studio-accent-amber" />,
                onClick: () => {
                  setQuotaUsed(1600);
                  appendLog('SUCCESS', 'Quota simulator reset to 1,600 units.');
                },
              },
              {
                label: 'Trigger Batch',
                icon: <Play className="w-3.5 h-3.5 text-studio-accent-red" />,
                onClick: () => appendLog('WARN', 'Batch pipeline queued (+450 units).'),
              },
            ]}
          />
        </div>

        {/* Interactive Controls */}
        <StudioCard variant="glass" className="p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-semibold">Buttons, Badges &amp; Inputs</h2>
            <div className="flex flex-wrap gap-2">
              <StudioBadge tone="emerald" pulseDot>Operational</StudioBadge>
              <StudioBadge tone="cyan">Gemini 2.5 Flash</StudioBadge>
              <StudioBadge tone="amber">Quota Warning</StudioBadge>
              <StudioBadge tone="crimson">Circuit Open</StudioBadge>
              <StudioBadge tone="purple">n8n Webhook</StudioBadge>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <StudioInput
              id="design-sample-input"
              label="Telemetry Filter Query"
              value={sampleInput}
              onChange={(e) => setSampleInput(e.target.value)}
              placeholder="Search workflow ID or channel..."
              hint="Uses obsidian surface-2 input field with electric cyan focus ring."
            />
            <StudioSelect
              id="design-sample-select"
              label="Accent Telemetry Channel"
              value={sampleTone}
              onChange={(e) => setSampleTone(e.target.value)}
            >
              <option value="cyan">Electric Cyan (#00F2FE)</option>
              <option value="crimson">Studio Flame (#FF2A36)</option>
              <option value="amber">Quota Amber (#FFB800)</option>
              <option value="emerald">Published Emerald (#00E599)</option>
            </StudioSelect>
          </div>

          <div className="flex flex-wrap gap-3">
            <StudioButton
              variant="primary"
              isLoading={isButtonBusy}
              leftIcon={<Play className="w-4 h-4" />}
              onClick={() => setIsButtonBusy((prev) => !prev)}
            >
              Deploy Workflow
            </StudioButton>
            <StudioButton
              variant="cyan"
              leftIcon={<Sparkles className="w-4 h-4" />}
              onClick={() => setToastFeedback('AI agent pipeline simulation triggered.')}
            >
              Trigger Feedback Toast
            </StudioButton>
            <StudioButton
              variant="secondary"
              aria-pressed={simulateLoading}
              onClick={() => setSimulateLoading((prev) => !prev)}
            >
              {simulateLoading ? 'Stop Loading State' : 'Simulate Loading'}
            </StudioButton>
            <StudioButton
              variant="secondary"
              aria-pressed={simulateEmpty}
              onClick={() => setSimulateEmpty((prev) => !prev)}
            >
              {simulateEmpty ? 'Restore Sample Data' : 'Simulate Empty State'}
            </StudioButton>
            <StudioButton variant="ghost">Ghost Action</StudioButton>
            <StudioButton variant="danger">Circuit Emergency Stop</StudioButton>
          </div>

          {toastFeedback && (
            <StudioFeedbackBanner
              tone="info"
              ariaLabel="Design system toast feedback"
              message={toastFeedback}
              onDismiss={() => setToastFeedback(null)}
            />
          )}

          <StudioEmptyState
            title="Empty Pipeline Template Preview"
            description="Reusable empty-state panel with snappy hover action and reduced-motion compliance."
            actionLabel="Show Toast Feedback"
            onAction={() => setToastFeedback('Empty state CTA invoked cleanly.')}
          />
        </StudioCard>
      </main>
    </div>
  );
};
