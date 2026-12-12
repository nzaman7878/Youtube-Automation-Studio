import React from 'react';
import { Link } from 'react-router-dom';
import { QuotaConstants } from '@yt-studio/shared';
import {
  Activity,
  ArrowRight,
  BookOpen,
  Cpu,
  Database,
  Layers,
  LayoutDashboard,
  Palette,
  Play,
  ShieldCheck,
  Sparkles,
  Workflow,
} from 'lucide-react';
import { TopNav } from '../components/layout/TopNav';
import {
  QuotaMeterWidget,
  StudioBadge,
  studioButtonClasses,
  StudioCard,
  StudioStatCard,
  TelemetryLogPanel,
  type TelemetryLogEntry,
} from '../components/ui';

const COMMAND_CENTER_LOGS: readonly TelemetryLogEntry[] = [
  {
    id: 'cc-1',
    timestamp: '14:22:01',
    severity: 'INFO',
    tag: 'SYNC',
    message: 'YouTube Data API v3 channel cache synchronized (2 channels).',
  },
  {
    id: 'cc-2',
    timestamp: '14:22:05',
    severity: 'SUCCESS',
    tag: 'LANGGRAPH',
    message: '7 autonomous agents ready with mandatory HITL gates.',
  },
  {
    id: 'cc-3',
    timestamp: '14:22:10',
    severity: 'WARN',
    tag: 'QUOTA',
    message: 'Daily circuit breaker armed at 85% (8,500 units).',
  },
];

export const StudioHomePage: React.FC = () => {
  const currentQuotaUsed = 1600;
  const quotaLimit = QuotaConstants.DEFAULT_DAILY_QUOTA_LIMIT;

  return (
    <div className="min-h-screen bg-studio-base text-studio-text-primary antialiased selection:bg-studio-accent-red selection:text-white">
      <TopNav />

      <main id="main-content" tabIndex={-1} className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
        {/* Hero Banner */}
        <StudioCard variant="elevated" className="p-6 sm:p-8">
          <div className="absolute -right-24 -top-24 w-96 h-96 bg-studio-accent-red/10 rounded-full blur-3xl pointer-events-none" />
          <div className="absolute -left-24 -bottom-24 w-96 h-96 bg-studio-accent-cyan/10 rounded-full blur-3xl pointer-events-none" />

          <div className="relative z-10 max-w-3xl space-y-4">
            <StudioBadge tone="crimson" pulseDot>
              <Sparkles className="w-3.5 h-3.5" />
              <span>Studio Obsidian Architecture Active</span>
            </StudioBadge>
            <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tighter">
              AI YouTube Operations Command Center
            </h1>
            <p className="text-studio-text-secondary text-sm sm:text-base leading-relaxed">
              MERN stack engine paired with self-hosted n8n workflows and LangGraph multi-agent
              teams. Engineered with strict YouTube API quota safety, AES-256-GCM token encryption,
              and human-in-the-loop engagement.
            </p>
            <div className="pt-2 flex flex-wrap gap-3">
              <Link
                to="/dashboard"
                className={studioButtonClasses({ variant: 'primary' })}
              >
                <LayoutDashboard className="w-4 h-4" />
                <span>Open Dashboard Overview</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
              <Link
                to="/docs"
                className={studioButtonClasses({ variant: 'secondary' })}
              >
                <BookOpen className="w-4 h-4 text-studio-accent-cyan" />
                <span>Explore Architecture &amp; Docs</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
              <Link
                to="/design-system"
                className={studioButtonClasses({ variant: 'ghost' })}
              >
                <Palette className="w-4 h-4 text-studio-accent-cyan" />
                <span>Stitch UI Library</span>
              </Link>
            </div>
          </div>
        </StudioCard>

        {/* Stitch-Imported Telemetry Stat Row */}
        <section
          aria-label="Command Center Telemetry Metrics"
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
        >
          <StudioStatCard
            label="Active Workflows"
            value={24}
            delta="+3 today"
            deltaTone="emerald"
            accent="crimson"
            icon={<Play className="w-4 h-4 text-studio-accent-red" />}
          />
          <StudioStatCard
            label="YouTube API Quota"
            value={`${Math.round((currentQuotaUsed / quotaLimit) * 100)}% Used`}
            delta="Safe Buffer"
            deltaTone="amber"
            accent="amber"
            icon={<Activity className="w-4 h-4 text-studio-accent-amber" />}
          />
          <StudioStatCard
            label="AI Agent Pipeline"
            value="7 Autonomous Nodes"
            delta="Gemini 2.0 Flash"
            deltaTone="cyan"
            accent="cyan"
            icon={<Cpu className="w-4 h-4 text-studio-accent-cyan" />}
          />
          <StudioStatCard
            label="Audit Trail"
            value="100% Captured"
            delta="Operational"
            deltaTone="emerald"
            accent="emerald"
            icon={<ShieldCheck className="w-4 h-4 text-studio-accent-emerald" />}
          />
        </section>

        {/* Quota Budget Progress Meter Widget (Extracted from Stitch Command Center) */}
        <QuotaMeterWidget usedUnits={currentQuotaUsed} dailyLimit={quotaLimit} />

        {/* Telemetry & System Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <TelemetryLogPanel
            className="lg:col-span-2"
            entries={COMMAND_CENTER_LOGS}
          />

          {/* Infrastructure Health */}
          <StudioCard variant="glass" accent="emerald" className="p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center space-x-2 text-studio-text-secondary text-xs uppercase tracking-wider font-semibold">
                <Database className="w-4 h-4 text-studio-accent-emerald" />
                <span>Infrastructure Cluster</span>
              </div>
              <StudioBadge tone="emerald">Operational</StudioBadge>
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="p-2.5 rounded-lg bg-studio-surface-1 border border-studio-border-subtle space-y-1">
                <div className="flex items-center space-x-1.5 text-studio-text-secondary">
                  <Database className="w-3 h-3 text-studio-accent-emerald" />
                  <span>MongoDB</span>
                </div>
                <p className="font-mono text-[11px] text-studio-text-primary font-semibold">
                  ReplicaSet rs0
                </p>
              </div>

              <div className="p-2.5 rounded-lg bg-studio-surface-1 border border-studio-border-subtle space-y-1">
                <div className="flex items-center space-x-1.5 text-studio-text-secondary">
                  <Layers className="w-3 h-3 text-studio-accent-amber" />
                  <span>Redis Queue</span>
                </div>
                <p className="font-mono text-[11px] text-studio-text-primary font-semibold">
                  BullMQ noevict
                </p>
              </div>

              <div className="p-2.5 rounded-lg bg-studio-surface-1 border border-studio-border-subtle space-y-1">
                <div className="flex items-center space-x-1.5 text-studio-text-secondary">
                  <Workflow className="w-3 h-3 text-studio-accent-purple" />
                  <span>n8n Engine</span>
                </div>
                <p className="font-mono text-[11px] text-studio-text-primary font-semibold">
                  Port 5678
                </p>
              </div>

              <div className="p-2.5 rounded-lg bg-studio-surface-1 border border-studio-border-subtle space-y-1">
                <div className="flex items-center space-x-1.5 text-studio-text-secondary">
                  <ShieldCheck className="w-3 h-3 text-studio-accent-cyan" />
                  <span>OAuth Vault</span>
                </div>
                <p className="font-mono text-[11px] text-studio-text-primary font-semibold">
                  AES-256-GCM
                </p>
              </div>
            </div>
          </StudioCard>
        </div>
      </main>
    </div>
  );
};
