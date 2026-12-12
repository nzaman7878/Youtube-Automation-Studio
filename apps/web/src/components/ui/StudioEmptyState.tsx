import React from 'react';
import { Link } from 'react-router-dom';
import { Inbox } from 'lucide-react';
import { cn } from '../../utils/cn';
import { StudioButton, studioButtonClasses } from './StudioButton';

export interface StudioEmptyStateProps {
  title: string;
  description: string;
  icon?: React.ReactNode;
  actionLabel?: string;
  onAction?: () => void;
  actionHref?: string;
  secondaryLabel?: string;
  onSecondaryAction?: () => void;
  className?: string;
}

export const StudioEmptyState: React.FC<StudioEmptyStateProps> = ({
  title,
  description,
  icon,
  actionLabel,
  onAction,
  actionHref,
  secondaryLabel,
  onSecondaryAction,
  className,
}) => {
  return (
    <div
      role="region"
      aria-label={title}
      className={cn(
        'motion-enter rounded-xl border border-dashed border-studio-border-medium bg-studio-surface-1/60 px-6 py-10 text-center flex flex-col items-center justify-center space-y-3',
        className,
      )}
    >
      <div className="w-11 h-11 rounded-full bg-studio-surface-2 border border-studio-border-medium flex items-center justify-center text-studio-accent-cyan shadow-elevation-1">
        {icon ?? <Inbox className="w-5 h-5" />}
      </div>
      <div className="max-w-md space-y-1">
        <h3 className="text-sm font-mono font-semibold text-studio-text-primary">
          {title}
        </h3>
        <p className="text-xs text-studio-text-secondary leading-relaxed">
          {description}
        </p>
      </div>

      {(actionLabel || secondaryLabel) && (
        <div className="pt-2 flex flex-wrap items-center justify-center gap-2.5">
          {actionLabel && actionHref && (
            <Link
              to={actionHref}
              className={studioButtonClasses({ variant: 'cyan', size: 'sm' })}
            >
              {actionLabel}
            </Link>
          )}
          {actionLabel && !actionHref && onAction && (
            <StudioButton variant="cyan" size="sm" onClick={onAction}>
              {actionLabel}
            </StudioButton>
          )}
          {secondaryLabel && onSecondaryAction && (
            <StudioButton
              variant="secondary"
              size="sm"
              onClick={onSecondaryAction}
            >
              {secondaryLabel}
            </StudioButton>
          )}
        </div>
      )}
    </div>
  );
};
