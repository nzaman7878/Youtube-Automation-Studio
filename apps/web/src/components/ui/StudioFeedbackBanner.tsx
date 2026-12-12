import React from 'react';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { cn } from '../../utils/cn';

export type StudioFeedbackTone = 'success' | 'info' | 'warning' | 'error';

export interface StudioFeedbackBannerProps {
  tone?: StudioFeedbackTone;
  message: string;
  onDismiss?: () => void;
  ariaLabel?: string;
  className?: string;
}

const TONE_CLASSES: Readonly<Record<StudioFeedbackTone, string>> = {
  success:
    'border-studio-accent-emerald/40 bg-studio-accent-emerald/10 text-studio-accent-emerald',
  info: 'border-studio-accent-cyan/40 bg-studio-accent-cyan/10 text-studio-accent-cyan',
  warning:
    'border-studio-accent-amber/40 bg-studio-accent-amber/10 text-studio-accent-amber',
  error: 'border-studio-border-accent bg-studio-accent-red/10 text-studio-accent-red',
};

function renderToneIcon(tone: StudioFeedbackTone): React.ReactNode {
  switch (tone) {
    case 'success':
      return <CheckCircle2 className="w-4 h-4 shrink-0" />;
    case 'warning':
    case 'error':
      return <AlertTriangle className="w-4 h-4 shrink-0" />;
    case 'info':
    default:
      return <Info className="w-4 h-4 shrink-0" />;
  }
}

export const StudioFeedbackBanner: React.FC<StudioFeedbackBannerProps> = ({
  tone = 'success',
  message,
  onDismiss,
  ariaLabel,
  className,
}) => {
  const isAlert = tone === 'error' || tone === 'warning';

  return (
    <div
      role={isAlert ? 'alert' : 'status'}
      aria-label={ariaLabel}
      className={cn(
        'motion-enter rounded-xl px-4 py-3 border text-xs sm:text-sm font-medium flex items-center justify-between gap-3',
        TONE_CLASSES[tone],
        className,
      )}
    >
      <div className="flex items-center gap-2.5 min-w-0">
        {renderToneIcon(tone)}
        <span className="truncate sm:whitespace-normal">{message}</span>
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss notification"
          className="p-1 rounded-md hover:bg-white/10 motion-snappy active:scale-[0.95] shrink-0"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
};
