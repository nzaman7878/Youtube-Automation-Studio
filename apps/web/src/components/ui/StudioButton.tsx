import React from 'react';
import { Loader2 } from 'lucide-react';
import { cn } from '../../utils/cn';

export type StudioButtonVariant =
  | 'primary'
  | 'cyan'
  | 'secondary'
  | 'ghost'
  | 'danger';

export type StudioButtonSize = 'sm' | 'md' | 'lg';

export interface StudioButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: StudioButtonVariant;
  size?: StudioButtonSize;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
  isLoading?: boolean;
}

const VARIANT_CLASSES: Readonly<Record<StudioButtonVariant, string>> = {
  primary:
    'bg-studio-accent-red hover:bg-studio-accent-red-hover text-white shadow-glow-red border border-studio-accent-red/50',
  cyan:
    'bg-studio-accent-cyan text-studio-base hover:opacity-90 border border-studio-accent-cyan/50 font-semibold',
  secondary:
    'bg-studio-surface-2 hover:bg-studio-surface-1 text-studio-text-primary border border-studio-border-medium hover:border-studio-border-highlight',
  ghost:
    'bg-transparent hover:bg-studio-surface-2 text-studio-text-secondary hover:text-studio-accent-cyan border border-transparent hover:border-studio-border-subtle',
  danger:
    'bg-studio-accent-red/15 hover:bg-studio-accent-red/25 text-studio-accent-red border border-studio-border-accent',
};

const SIZE_CLASSES: Readonly<Record<StudioButtonSize, string>> = {
  sm: 'px-2.5 py-1.5 text-xs rounded-md',
  md: 'px-4 py-2 text-xs sm:text-sm rounded-lg',
  lg: 'px-5 py-2.5 text-sm rounded-lg',
};

export function studioButtonClasses(options?: {
  variant?: StudioButtonVariant;
  size?: StudioButtonSize;
  className?: string;
}): string {
  const variant = options?.variant ?? 'primary';
  const size = options?.size ?? 'md';
  return cn(
    'inline-flex items-center justify-center gap-2 font-semibold tracking-wide motion-snappy active:scale-[0.98] disabled:opacity-50 disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-accent-cyan/70',
    VARIANT_CLASSES[variant],
    SIZE_CLASSES[size],
    options?.className,
  );
}

export const StudioButton: React.FC<StudioButtonProps> = ({
  variant = 'primary',
  size = 'md',
  leftIcon,
  rightIcon,
  isLoading = false,
  disabled,
  className,
  children,
  type = 'button',
  ...props
}) => {
  return (
    <button
      type={type}
      disabled={disabled || isLoading}
      aria-busy={isLoading || undefined}
      className={studioButtonClasses({ variant, size, className })}
      {...props}
    >
      {isLoading ? (
        <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
      ) : (
        leftIcon
      )}
      <span>{children}</span>
      {!isLoading && rightIcon}
    </button>
  );
};
