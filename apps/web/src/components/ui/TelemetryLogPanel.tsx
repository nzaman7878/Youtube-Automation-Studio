import React from 'react';
import { Terminal } from 'lucide-react';
import { cn } from '../../utils/cn';
import { StudioCard, StudioCardHeader } from './StudioCard';
import { StudioSkeleton } from './StudioSkeleton';

export type TelemetrySeverity = 'INFO' | 'SUCCESS' | 'WARN' | 'ERROR';

export interface TelemetryLogEntry {
  id: string;
  timestamp: string;
  severity: TelemetrySeverity;
  tag?: string;
  message: string;
}

export interface TelemetryQuickAction {
  label: string;
  icon?: React.ReactNode;
  onClick: () => void;
}

export interface TelemetryLogPanelProps {
  title?: string;
  entries: readonly TelemetryLogEntry[];
  quickActions?: readonly TelemetryQuickAction[];
  isLive?: boolean;
  isLoading?: boolean;
  className?: string;
}

const SEVERITY_CLASSES: Readonly<Record<TelemetrySeverity, string>> = {
  INFO: 'text-studio-accent-cyan',
  SUCCESS: 'text-studio-accent-emerald',
  WARN: 'text-studio-accent-amber',
  ERROR: 'text-studio-accent-red',
};

export const TelemetryLogPanel: React.FC<TelemetryLogPanelProps> = ({
  title = 'Live AI Telemetry Stream',
  entries,
  quickActions,
  isLive = true,
  isLoading = false,
  className,
}) => {
  return (
    <StudioCard variant="obsidian" className={cn('flex flex-col', className)}>
      <StudioCardHeader
        icon={<Terminal className="w-4 h-4 text-studio-accent-cyan" />}
        title={title}
        actions={
          isLive ? (
            <span
              aria-label="Live telemetry indicator"
              className="w-2 h-2 rounded-full bg-studio-accent-cyan animate-pulse"
            />
          ) : undefined
        }
      />

      <div
        role="log"
        aria-label={title}
        aria-busy={isLoading || undefined}
        className="p-4 bg-studio-base font-mono text-xs space-y-2 max-h-64 overflow-y-auto tabular-nums"
      >
        {isLoading ? (
          <div className="space-y-2" role="status" aria-label={`Loading ${title}`}>
            <StudioSkeleton className="h-3.5 w-11/12" />
            <StudioSkeleton className="h-3.5 w-4/5" />
            <StudioSkeleton className="h-3.5 w-3/4" />
          </div>
        ) : entries.length === 0 ? (
          <p className="text-studio-text-muted">No telemetry events recorded yet.</p>
        ) : (
          entries.map((entry) => (
            <div key={entry.id} className="text-studio-text-secondary leading-relaxed motion-enter">
              <span className="text-studio-text-muted">[{entry.timestamp}]</span>{' '}
              <span className={cn('font-semibold', SEVERITY_CLASSES[entry.severity])}>
                {entry.tag ?? entry.severity}:
              </span>{' '}
              <span className="text-studio-text-primary">{entry.message}</span>
            </div>
          ))
        )}
      </div>

      {quickActions && quickActions.length > 0 && (
        <div className="p-3 border-t border-studio-border-subtle bg-studio-surface-2/40 grid grid-cols-3 gap-2">
          {quickActions.map((action) => (
            <button
              key={action.label}
              type="button"
              onClick={action.onClick}
              className="bg-studio-surface-2 border border-studio-border-medium hover:border-studio-accent-cyan text-studio-text-primary font-mono text-[11px] py-2 px-2 rounded-md transition-all active:scale-[0.98] flex flex-col items-center justify-center gap-1"
            >
              {action.icon}
              <span>{action.label}</span>
            </button>
          ))}
        </div>
      )}
    </StudioCard>
  );
};
