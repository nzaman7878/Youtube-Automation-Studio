import React from 'react';
import { QuotaConstants } from '@yt-studio/shared';
import { AlertTriangle, Gauge } from 'lucide-react';
import { StudioBadge } from './StudioBadge';
import { StudioCard } from './StudioCard';

export interface QuotaMeterWidgetProps {
  usedUnits: number;
  dailyLimit?: number;
  circuitBreakerPercent?: number;
  resetLabel?: string;
  className?: string;
}

export const QuotaMeterWidget: React.FC<QuotaMeterWidgetProps> = ({
  usedUnits,
  dailyLimit = QuotaConstants.DEFAULT_DAILY_QUOTA_LIMIT,
  circuitBreakerPercent = QuotaConstants.CIRCUIT_BREAKER_THRESHOLD_PERCENT,
  resetLabel = 'PST Reset 00:00',
  className,
}) => {
  const safeLimit = Math.max(1, dailyLimit);
  const clampedPercent = Math.min(100, Math.max(0, Math.round((usedUnits / safeLimit) * 100)));
  const thresholdUnits = Math.round((safeLimit * circuitBreakerPercent) / 100);
  const isNearLimit = clampedPercent >= circuitBreakerPercent;

  return (
    <StudioCard variant="glass" className={`p-5 space-y-4 ${className ?? ''}`}>
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div className="flex items-center gap-3">
          <div className="p-2 rounded-lg bg-studio-accent-amber/10 text-studio-accent-amber">
            <Gauge className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-mono font-semibold text-studio-text-primary">
              YouTube Data API v3 Quota Budget
            </h2>
            <p className="text-xs text-studio-text-secondary">
              Daily limit: {safeLimit.toLocaleString('en-US')} units • {resetLabel}
            </p>
          </div>
        </div>

        <StudioBadge tone={isNearLimit ? 'crimson' : 'amber'}>
          <AlertTriangle className="w-3 h-3" />
          <span>
            Circuit Breaker: {thresholdUnits.toLocaleString('en-US')} units ({circuitBreakerPercent}%)
          </span>
        </StudioBadge>
      </div>

      <div
        role="progressbar"
        aria-label="YouTube API Quota Usage"
        aria-valuenow={clampedPercent}
        aria-valuemin={0}
        aria-valuemax={100}
        className="relative w-full h-3.5 rounded-full bg-studio-surface-2 overflow-hidden border border-studio-border-subtle"
      >
        <div
          className="h-full bg-gradient-to-r from-studio-accent-emerald via-studio-accent-cyan to-studio-accent-amber transition-all duration-500 rounded-full"
          style={{ width: `${clampedPercent}%` }}
        />
        <div
          aria-hidden="true"
          className="absolute top-0 bottom-0 w-0.5 bg-studio-accent-red z-10 shadow-glow-red"
          style={{ left: `${Math.min(100, Math.max(0, circuitBreakerPercent))}%` }}
          title={`Circuit Breaker Threshold (${circuitBreakerPercent}%)`}
        />
      </div>

      <div className="flex justify-between items-center text-xs font-mono tabular-nums text-studio-text-muted">
        <span>0 Units</span>
        <span className={isNearLimit ? 'text-studio-accent-red font-semibold' : 'text-studio-accent-amber font-semibold'}>
          {usedUnits.toLocaleString('en-US')} / {safeLimit.toLocaleString('en-US')} units ({clampedPercent}% Used)
        </span>
        <span>{safeLimit.toLocaleString('en-US')} Limit</span>
      </div>
    </StudioCard>
  );
};
