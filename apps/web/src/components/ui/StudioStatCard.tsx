import React from 'react';
import { cn } from '../../utils/cn';
import { StudioCard, type StudioAccentColor } from './StudioCard';

export interface StudioStatCardProps {
  label: string;
  value: string | number;
  icon?: React.ReactNode;
  delta?: string;
  deltaTone?: 'emerald' | 'amber' | 'crimson' | 'cyan' | 'neutral';
  accent?: StudioAccentColor;
  className?: string;
}

const VALUE_TONE_CLASSES: Readonly<Record<StudioAccentColor, string>> = {
  crimson: 'text-studio-text-primary',
  cyan: 'text-studio-accent-cyan',
  amber: 'text-studio-accent-amber',
  emerald: 'text-studio-accent-emerald',
  purple: 'text-studio-accent-purple',
  none: 'text-studio-text-primary',
};

const DELTA_CLASSES: Readonly<
  Record<NonNullable<StudioStatCardProps['deltaTone']>, string>
> = {
  emerald: 'text-studio-accent-emerald',
  amber: 'text-studio-accent-amber',
  crimson: 'text-studio-accent-red',
  cyan: 'text-studio-accent-cyan',
  neutral: 'text-studio-text-muted',
};

export const StudioStatCard: React.FC<StudioStatCardProps> = ({
  label,
  value,
  icon,
  delta,
  deltaTone = 'emerald',
  accent = 'cyan',
  className,
}) => {
  return (
    <StudioCard
      variant="obsidian"
      accent={accent}
      className={cn('p-4 flex flex-col justify-between hover:border-studio-border-highlight', className)}
    >
      <div className="flex items-start justify-between gap-2">
        <span className="text-[11px] font-mono uppercase tracking-wider text-studio-text-secondary">
          {label}
        </span>
        {icon}
      </div>

      <div className="mt-4 flex items-baseline justify-between gap-2">
        <span
          className={cn(
            'text-2xl font-bold font-mono tabular-nums',
            VALUE_TONE_CLASSES[accent],
          )}
        >
          {typeof value === 'number' ? value.toLocaleString('en-US') : value}
        </span>
        {delta && (
          <span className={cn('text-xs font-mono tabular-nums', DELTA_CLASSES[deltaTone])}>
            {delta}
          </span>
        )}
      </div>
    </StudioCard>
  );
};
