import React from 'react';
import { cn } from '../../utils/cn';

export interface StudioPageHeaderProps {
  eyebrow: string;
  eyebrowIcon?: React.ReactNode;
  title: string;
  description?: string;
  actions?: React.ReactNode;
  className?: string;
}

export const StudioPageHeader: React.FC<StudioPageHeaderProps> = ({
  eyebrow,
  eyebrowIcon,
  title,
  description,
  actions,
  className,
}) => {
  return (
    <div
      className={cn(
        'flex flex-col md:flex-row md:items-center md:justify-between gap-4',
        className,
      )}
    >
      <div className="space-y-1">
        <div className="inline-flex items-center space-x-2 text-xs font-mono uppercase tracking-wider text-studio-accent-cyan">
          {eyebrowIcon}
          <span>{eyebrow}</span>
        </div>
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-studio-text-primary">
          {title}
        </h1>
        {description && (
          <p className="text-sm text-studio-text-secondary max-w-3xl">{description}</p>
        )}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-3">{actions}</div>}
    </div>
  );
};

export interface StudioInputProps
  extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  hint?: string;
  error?: string;
}

export const StudioInput: React.FC<StudioInputProps> = ({
  label,
  hint,
  error,
  id,
  className,
  ...props
}) => {
  const hintId = id && hint ? `${id}-hint` : undefined;
  const errorId = id && error ? `${id}-error` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(' ') || undefined;

  return (
    <div className="space-y-1.5">
      {label && (
        <label
          htmlFor={id}
          className="block text-xs font-mono uppercase tracking-wider text-studio-text-muted"
        >
          {label}
        </label>
      )}
      <input
        id={id}
        aria-invalid={error ? true : props['aria-invalid']}
        aria-describedby={describedBy}
        className={cn(
          'w-full min-h-[40px] px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary placeholder:text-studio-text-muted focus:border-studio-accent-cyan focus:ring-1 focus:ring-studio-accent-cyan/40 transition-colors',
          error && 'border-studio-border-accent',
          className,
        )}
        {...props}
      />
      {error && (
        <p id={errorId} role="alert" className="text-[11px] text-studio-accent-red">
          {error}
        </p>
      )}
      {hint && (
        <p id={hintId} className="text-[11px] text-studio-text-muted">
          {hint}
        </p>
      )}
    </div>
  );
};

export interface StudioSelectProps
  extends React.SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
}

export const StudioSelect: React.FC<StudioSelectProps> = ({
  label,
  id,
  className,
  children,
  ...props
}) => {
  return (
    <div className="space-y-1.5">
      {label && (
        <label
          htmlFor={id}
          className="block text-xs font-mono uppercase tracking-wider text-studio-text-muted"
        >
          {label}
        </label>
      )}
      <select
        id={id}
        className={cn(
          'w-full min-h-[40px] px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary focus:border-studio-accent-cyan focus:ring-1 focus:ring-studio-accent-cyan/40 transition-colors',
          className,
        )}
        {...props}
      >
        {children}
      </select>
    </div>
  );
};
