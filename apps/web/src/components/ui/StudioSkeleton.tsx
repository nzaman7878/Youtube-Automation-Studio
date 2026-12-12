import React from 'react';
import { cn } from '../../utils/cn';
import { StudioCard } from './StudioCard';

export interface StudioSkeletonProps {
  className?: string;
}

export const StudioSkeleton: React.FC<StudioSkeletonProps> = ({ className }) => {
  return (
    <div
      aria-hidden="true"
      className={cn(
        'rounded-md studio-shimmer border border-studio-border-subtle/50',
        className,
      )}
    />
  );
};

export interface StudioStatSkeletonProps {
  count?: number;
  label?: string;
  className?: string;
}

export const StudioStatSkeleton: React.FC<StudioStatSkeletonProps> = ({
  count = 4,
  label = 'Loading telemetry metrics',
  className,
}) => {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={label}
      className={cn('grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4', className)}
    >
      {Array.from({ length: count }, (_, idx) => (
        <StudioCard key={idx} variant="obsidian" className="p-4 space-y-4">
          <div className="flex items-center justify-between">
            <StudioSkeleton className="h-3 w-24" />
            <StudioSkeleton className="h-4 w-4 rounded-full" />
          </div>
          <div className="flex items-baseline justify-between">
            <StudioSkeleton className="h-7 w-20" />
            <StudioSkeleton className="h-3.5 w-14" />
          </div>
        </StudioCard>
      ))}
    </div>
  );
};

export interface StudioTableSkeletonProps {
  columns?: number;
  rows?: number;
  label?: string;
  className?: string;
}

export const StudioTableSkeleton: React.FC<StudioTableSkeletonProps> = ({
  columns = 5,
  rows = 4,
  label = 'Loading table rows',
  className,
}) => {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={label}
      className={cn('p-4 space-y-3', className)}
    >
      {Array.from({ length: rows }, (_, rIdx) => (
        <div
          key={rIdx}
          className="grid gap-4 py-2 border-b border-studio-border-subtle last:border-b-0"
          style={{
            gridTemplateColumns: `repeat(${Math.max(1, columns)}, minmax(0, 1fr))`,
          }}
        >
          {Array.from({ length: columns }, (__, cIdx) => (
            <StudioSkeleton
              key={cIdx}
              className={cn('h-4', cIdx === 0 ? 'w-3/4' : 'w-2/3')}
            />
          ))}
        </div>
      ))}
    </div>
  );
};

export interface StudioCardSkeletonProps {
  lines?: number;
  label?: string;
  className?: string;
}

export const StudioCardSkeleton: React.FC<StudioCardSkeletonProps> = ({
  lines = 4,
  label = 'Loading panel content',
  className,
}) => {
  return (
    <StudioCard
      variant="obsidian"
      role="status"
      aria-busy="true"
      aria-label={label}
      className={cn('p-5 space-y-3', className)}
    >
      <StudioSkeleton className="h-4 w-1/3" />
      <div className="space-y-2 pt-1">
        {Array.from({ length: lines }, (_, idx) => (
          <StudioSkeleton
            key={idx}
            className={cn('h-3.5', idx === lines - 1 ? 'w-4/5' : 'w-full')}
          />
        ))}
      </div>
    </StudioCard>
  );
};
