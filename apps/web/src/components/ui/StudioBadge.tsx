import React from 'react';
import { cn } from '../../utils/cn';

export type StudioBadgeTone =
  | 'emerald'
  | 'amber'
  | 'crimson'
  | 'cyan'
  | 'purple'
  | 'neutral';

export interface StudioBadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  tone?: StudioBadgeTone;
  pulseDot?: boolean;
}

const TONE_CLASSES: Readonly<Record<StudioBadgeTone, string>> = {
  emerald:
    'bg-studio-accent-emerald/15 text-studio-accent-emerald border-studio-accent-emerald/35',
  amber:
    'bg-studio-accent-amber/15 text-studio-accent-amber border-studio-accent-amber/35',
  crimson:
    'bg-studio-accent-red/15 text-studio-accent-red border-studio-accent-red/35',
  cyan: 'bg-studio-accent-cyan/15 text-studio-accent-cyan border-studio-accent-cyan/35',
  purple:
    'bg-studio-accent-purple/15 text-studio-accent-purple border-studio-accent-purple/35',
  neutral:
    'bg-studio-surface-2 text-studio-text-secondary border-studio-border-medium',
};

const DOT_CLASSES: Readonly<Record<StudioBadgeTone, string>> = {
  emerald: 'bg-studio-accent-emerald',
  amber: 'bg-studio-accent-amber',
  crimson: 'bg-studio-accent-red',
  cyan: 'bg-studio-accent-cyan',
  purple: 'bg-studio-accent-purple',
  neutral: 'bg-studio-text-muted',
};

export const StudioBadge: React.FC<StudioBadgeProps> = ({
  tone = 'neutral',
  pulseDot = false,
  className,
  children,
  ...props
}) => {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-mono tabular-nums font-medium border',
        TONE_CLASSES[tone],
        className,
      )}
      {...props}
    >
      {pulseDot && (
        <span
          aria-hidden="true"
          className={cn('w-1.5 h-1.5 rounded-full animate-pulse', DOT_CLASSES[tone])}
        />
      )}
      <span>{children}</span>
    </span>
  );
};
