import React from 'react';
import { cn } from '../../utils/cn';

export type StudioCardVariant = 'glass' | 'obsidian' | 'elevated';
export type StudioAccentColor =
  | 'crimson'
  | 'cyan'
  | 'amber'
  | 'emerald'
  | 'purple'
  | 'none';

export interface StudioCardProps extends React.HTMLAttributes<HTMLDivElement> {
  variant?: StudioCardVariant;
  accent?: StudioAccentColor;
  interactive?: boolean;
}

const CARD_VARIANT_CLASSES: Readonly<Record<StudioCardVariant, string>> = {
  glass: 'glass-panel rounded-xl border border-studio-border-subtle',
  obsidian: 'bg-studio-surface-1 rounded-xl border border-studio-border-medium shadow-elevation-1',
  elevated: 'glass-panel-elevated rounded-2xl border border-studio-border-medium',
};

const ACCENT_STRIPE_CLASSES: Readonly<Record<StudioAccentColor, string>> = {
  crimson: 'from-studio-accent-red to-transparent',
  cyan: 'from-studio-accent-cyan to-transparent',
  amber: 'from-studio-accent-amber to-transparent',
  emerald: 'from-studio-accent-emerald to-transparent',
  purple: 'from-studio-accent-purple to-transparent',
  none: '',
};

export const StudioCard: React.FC<StudioCardProps> = ({
  variant = 'obsidian',
  accent = 'none',
  interactive = false,
  className,
  children,
  ...props
}) => {
  return (
    <div
      className={cn(
        'relative overflow-hidden motion-snappy',
        CARD_VARIANT_CLASSES[variant],
        interactive && 'motion-card-interactive',
        className,
      )}
      {...props}
    >
      {accent !== 'none' && (
        <div
          aria-hidden="true"
          className={cn(
            'absolute top-0 left-0 w-full h-[2px] bg-gradient-to-r',
            ACCENT_STRIPE_CLASSES[accent],
          )}
        />
      )}
      {children}
    </div>
  );
};

export interface StudioCardHeaderProps extends React.HTMLAttributes<HTMLDivElement> {
  icon?: React.ReactNode;
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}

export const StudioCardHeader: React.FC<StudioCardHeaderProps> = ({
  icon,
  title,
  subtitle,
  actions,
  className,
  ...props
}) => {
  return (
    <div
      className={cn(
        'px-5 py-4 border-b border-studio-border-subtle bg-studio-surface-2/40 flex flex-wrap items-center justify-between gap-3',
        className,
      )}
      {...props}
    >
      <div className="flex items-center gap-2.5 min-w-0">
        {icon}
        <div className="min-w-0">
          <h3 className="text-sm font-mono font-semibold text-studio-text-primary truncate">
            {title}
          </h3>
          {subtitle && (
            <p className="text-xs text-studio-text-secondary truncate">{subtitle}</p>
          )}
        </div>
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
};

export const StudioCardFooter: React.FC<React.HTMLAttributes<HTMLDivElement>> = ({
  className,
  children,
  ...props
}) => {
  return (
    <div
      className={cn(
        'px-5 py-3 border-t border-studio-border-subtle bg-studio-surface-2/30 flex items-center justify-between gap-3 text-xs text-studio-text-secondary',
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
};
