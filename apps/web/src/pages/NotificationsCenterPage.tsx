import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  NotificationCategoryEnum,
  type NotificationCategory,
  type NotificationDigestFrequency,
  type NotificationSeverity,
  type UpdateNotificationPreferencesInput,
} from '@yt-studio/shared';
import {
  AlertTriangle,
  Bell,
  CheckCheck,
  CheckCircle2,
  Info,
  Mail,
  Send,
  Settings2,
  Trash2,
} from 'lucide-react';
import { TopNav } from '../components/layout/TopNav';
import {
  StudioCardSkeleton,
  StudioEmptyState,
  StudioFeedbackBanner,
} from '../components/ui';
import { useChannelStore } from '../stores/channel.store';

export interface NotificationItemView {
  id: string;
  channelId?: string;
  category: NotificationCategory;
  severity: NotificationSeverity;
  title: string;
  message: string;
  actionUrl?: string;
  isRead: boolean;
  emailDispatched: boolean;
  emailRecipient?: string;
  createdAt: string;
}

export interface NotificationPrefsView {
  inAppEnabled: boolean;
  emailEnabled: boolean;
  recipientEmail: string;
  digestFrequency: NotificationDigestFrequency;
}

export const DEFAULT_DEMO_NOTIFICATIONS: readonly NotificationItemView[] = [
  {
    id: 'notif-1',
    channelId: 'ch-demo-1',
    category: 'QUOTA_ALERT',
    severity: 'WARNING',
    title: 'YouTube Daily Quota at 82% Threshold',
    message:
      'Channel Creator Lab Main has consumed 8,200 / 10,000 PST units. Circuit breaker reserves 6,000 units for scheduled uploads.',
    actionUrl: '/dashboard',
    isRead: false,
    emailDispatched: true,
    emailRecipient: 'studio-ops@creatorlab.dev',
    createdAt: '2026-12-07T18:20:00.000Z',
  },
  {
    id: 'notif-2',
    channelId: 'ch-demo-1',
    category: 'PUBLISH',
    severity: 'SUCCESS',
    title: 'Scheduled Video Published Cleanly',
    message:
      'YouTube Quota Circuit Breaker Architecture transitioned from SCHEDULED to PUBLIC.',
    actionUrl: '/analytics/videos/vid-ana-1',
    isRead: false,
    emailDispatched: false,
    createdAt: '2026-12-07T17:10:00.000Z',
  },
  {
    id: 'notif-3',
    channelId: 'ch-demo-2',
    category: 'COMMENT',
    severity: 'INFO',
    title: 'New Flagged Comment Requires Review',
    message:
      'Moderation queue flagged a high-confidence SPAM comment on 60s n8n HMAC Webhook Signing Tip.',
    actionUrl: '/comments',
    isRead: true,
    emailDispatched: false,
    createdAt: '2026-12-07T15:30:00.000Z',
  },
  {
    id: 'notif-4',
    category: 'WORKFLOW_FAILURE',
    severity: 'CRITICAL',
    title: 'n8n Webhook Delivery Moved to DLQ',
    message:
      'Execution #exec-992 failed after 3 retry attempts due to upstream timeout.',
    actionUrl: '/automation/runs',
    isRead: false,
    emailDispatched: true,
    emailRecipient: 'studio-ops@creatorlab.dev',
    createdAt: '2026-12-07T14:05:00.000Z',
  },
];

function getSeverityIcon(severity: NotificationSeverity): React.ReactNode {
  switch (severity) {
    case 'SUCCESS':
      return <CheckCircle2 className="w-4 h-4 text-studio-accent-emerald shrink-0" />;
    case 'WARNING':
      return <AlertTriangle className="w-4 h-4 text-studio-accent-amber shrink-0" />;
    case 'CRITICAL':
      return <AlertTriangle className="w-4 h-4 text-studio-accent-red shrink-0" />;
    case 'INFO':
    default:
      return <Info className="w-4 h-4 text-studio-accent-cyan shrink-0" />;
  }
}

export interface NotificationsCenterPageProps {
  initialNotifications?: readonly NotificationItemView[];
  initialPreferences?: NotificationPrefsView;
  isLoading?: boolean;
  onMarkRead?: (notificationId: string) => Promise<void> | void;
  onMarkAllRead?: () => Promise<void> | void;
  onDismissNotification?: (notificationId: string) => Promise<void> | void;
  onSavePreferences?: (
    input: UpdateNotificationPreferencesInput,
  ) => Promise<void> | void;
  onSendTestNotification?: (input: {
    deliverEmail: boolean;
    recipientEmail: string;
  }) => Promise<void> | void;
}

export const NotificationsCenterPage: React.FC<NotificationsCenterPageProps> = ({
  initialNotifications = DEFAULT_DEMO_NOTIFICATIONS,
  initialPreferences = {
    inAppEnabled: true,
    emailEnabled: true,
    recipientEmail: 'studio-ops@creatorlab.dev',
    digestFrequency: 'INSTANT',
  },
  isLoading = false,
  onMarkRead,
  onMarkAllRead,
  onDismissNotification,
  onSavePreferences,
  onSendTestNotification,
}) => {
  const { selectedChannelId } = useChannelStore();
  const [notifications, setNotifications] = useState<NotificationItemView[]>([
    ...initialNotifications,
  ]);
  const [readFilter, setReadFilter] = useState<'ALL' | 'UNREAD'>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | NotificationCategory>(
    'ALL',
  );

  const [inAppEnabled, setInAppEnabled] = useState(initialPreferences.inAppEnabled);
  const [emailEnabled, setEmailEnabled] = useState(initialPreferences.emailEnabled);
  const [recipientEmail, setRecipientEmail] = useState(
    initialPreferences.recipientEmail,
  );
  const [digestFrequency, setDigestFrequency] = useState<NotificationDigestFrequency>(
    initialPreferences.digestFrequency,
  );

  const [isBusy, setIsBusy] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const channelNotifications = useMemo(() => {
    if (!selectedChannelId || selectedChannelId === 'ALL') return notifications;
    return notifications.filter(
      (n) => !n.channelId || n.channelId === selectedChannelId,
    );
  }, [notifications, selectedChannelId]);

  const visibleNotifications = useMemo(() => {
    return channelNotifications.filter((n) => {
      if (readFilter === 'UNREAD' && n.isRead) return false;
      if (categoryFilter !== 'ALL' && n.category !== categoryFilter) return false;
      return true;
    });
  }, [channelNotifications, readFilter, categoryFilter]);

  const summary = useMemo(() => {
    let unread = 0;
    let emailed = 0;
    let critical = 0;
    for (const item of channelNotifications) {
      if (!item.isRead) unread += 1;
      if (item.emailDispatched) emailed += 1;
      if (item.severity === 'CRITICAL') critical += 1;
    }
    return {
      total: channelNotifications.length,
      unread,
      emailed,
      critical,
    };
  }, [channelNotifications]);

  const handleMarkRead = async (item: NotificationItemView) => {
    setErrorBanner(null);
    setStatusMessage(null);
    setIsBusy(true);
    try {
      await onMarkRead?.(item.id);
      setNotifications((prev) =>
        prev.map((n) => (n.id === item.id ? { ...n, isRead: true } : n)),
      );
      setStatusMessage(`Marked "${item.title}" as read.`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleMarkAllRead = async () => {
    setErrorBanner(null);
    setStatusMessage(null);
    setIsBusy(true);
    try {
      await onMarkAllRead?.();
      setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
      setStatusMessage('All workspace notifications marked as read.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleDismiss = async (item: NotificationItemView) => {
    setErrorBanner(null);
    setStatusMessage(null);
    setIsBusy(true);
    try {
      await onDismissNotification?.(item.id);
      setNotifications((prev) => prev.filter((n) => n.id !== item.id));
      setStatusMessage(`Dismissed "${item.title}".`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleSavePrefs = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorBanner(null);
    setStatusMessage(null);

    if (emailEnabled && !recipientEmail.includes('@')) {
      setErrorBanner('Enter a valid recipient email when email alerts are enabled.');
      return;
    }

    setIsBusy(true);
    try {
      await onSavePreferences?.({
        inAppEnabled,
        emailEnabled,
        recipientEmail: recipientEmail.trim(),
        digestFrequency,
      });
      setStatusMessage('Saved in-app and email notification preferences.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleSendTest = async () => {
    setErrorBanner(null);
    setStatusMessage(null);
    setIsBusy(true);
    try {
      await onSendTestNotification?.({
        deliverEmail: emailEnabled,
        recipientEmail: recipientEmail.trim(),
      });
      const testNotif: NotificationItemView = {
        id: `notif-test-${Date.now()}`,
        ...(selectedChannelId !== 'ALL' ? { channelId: selectedChannelId } : {}),
        category: 'SYSTEM',
        severity: 'SUCCESS',
        title: 'Test Alert Verified',
        message: emailEnabled
          ? `Dispatched both in-app banner and email delivery to ${recipientEmail}.`
          : 'Dispatched in-app notification banner.',
        isRead: false,
        emailDispatched: emailEnabled,
        ...(emailEnabled ? { emailRecipient: recipientEmail.trim() } : {}),
        createdAt: new Date().toISOString(),
      };
      setNotifications((prev) => [testNotif, ...prev]);
      setStatusMessage('Test notification delivered cleanly.');
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-studio-bg-primary text-studio-text-primary">
      <TopNav />

      <main id="main-content" tabIndex={-1} className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center space-x-2 text-xs font-mono uppercase tracking-wider text-studio-accent-cyan">
              <Bell className="w-4 h-4" />
              <span>Real-Time &amp; Email Dispatch</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">
              Notifications Center
            </h1>
            <p className="text-sm text-studio-text-secondary">
              Stay ahead of YouTube quota warnings, approval gates, upload completions, and DLQ workflow alerts via in-app feed and email.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 self-start md:self-auto">
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void handleSendTest()}
              className="inline-flex items-center space-x-1.5 px-3 py-2 rounded-lg bg-studio-surface-2 hover:bg-studio-surface-1 border border-studio-border-medium text-xs font-semibold text-studio-accent-cyan"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Send Test Alert</span>
            </button>

            <button
              type="button"
              disabled={isBusy || summary.unread === 0}
              onClick={() => void handleMarkAllRead()}
              className="inline-flex items-center space-x-1.5 px-4 py-2 rounded-lg bg-studio-accent-cyan text-studio-bg-primary text-xs font-semibold hover:opacity-90 disabled:opacity-50"
            >
              <CheckCheck className="w-4 h-4" />
              <span>Mark All Read</span>
            </button>
          </div>
        </div>

        <section
          aria-label="Notifications Summary"
          className="grid grid-cols-2 lg:grid-cols-4 gap-4"
        >
          <div className="glass-panel rounded-xl p-4 space-y-1">
            <span className="text-xs font-mono uppercase text-studio-text-muted">
              Unread Alerts
            </span>
            <p className="text-2xl font-bold text-studio-accent-amber">
              {summary.unread.toLocaleString('en-US')}
            </p>
          </div>
          <div className="glass-panel rounded-xl p-4 space-y-1">
            <span className="text-xs font-mono uppercase text-studio-text-muted">
              Total Inbox
            </span>
            <p className="text-2xl font-bold">
              {summary.total.toLocaleString('en-US')}
            </p>
          </div>
          <div className="glass-panel rounded-xl p-4 space-y-1">
            <span className="text-xs font-mono uppercase text-studio-text-muted">
              Emails Dispatched
            </span>
            <p className="text-2xl font-bold text-studio-accent-cyan">
              {summary.emailed.toLocaleString('en-US')}
            </p>
          </div>
          <div className="glass-panel rounded-xl p-4 space-y-1">
            <span className="text-xs font-mono uppercase text-studio-text-muted">
              Critical Alerts
            </span>
            <p className="text-2xl font-bold text-studio-accent-red">
              {summary.critical.toLocaleString('en-US')}
            </p>
          </div>
        </section>

        {errorBanner && (
          <StudioFeedbackBanner
            tone="error"
            message={errorBanner}
            onDismiss={() => setErrorBanner(null)}
          />
        )}

        {statusMessage && (
          <StudioFeedbackBanner
            tone="success"
            message={statusMessage}
            onDismiss={() => setStatusMessage(null)}
          />
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Feed */}
          <div className="lg:col-span-8 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div
                className="flex items-center gap-2"
                role="tablist"
                aria-label="Notification read status filter"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={readFilter === 'ALL'}
                  onClick={() => setReadFilter('ALL')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${
                    readFilter === 'ALL'
                      ? 'bg-studio-accent-cyan/15 text-studio-accent-cyan border-studio-accent-cyan/50'
                      : 'bg-studio-surface-2 text-studio-text-secondary border-studio-border-subtle'
                  }`}
                >
                  All ({channelNotifications.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={readFilter === 'UNREAD'}
                  onClick={() => setReadFilter('UNREAD')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${
                    readFilter === 'UNREAD'
                      ? 'bg-studio-accent-cyan/15 text-studio-accent-cyan border-studio-accent-cyan/50'
                      : 'bg-studio-surface-2 text-studio-text-secondary border-studio-border-subtle'
                  }`}
                >
                  Unread Only ({summary.unread})
                </button>
              </div>

              <select
                aria-label="Filter notification category"
                value={categoryFilter}
                onChange={(e) =>
                  setCategoryFilter(e.target.value as 'ALL' | NotificationCategory)
                }
                className="px-3 py-1.5 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-xs text-studio-text-primary"
              >
                <option value="ALL">All Categories</option>
                {NotificationCategoryEnum.options.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            {isLoading ? (
              <div className="space-y-3">
                <StudioCardSkeleton lines={2} label="Loading Notifications Feed" />
                <StudioCardSkeleton lines={2} label="Loading Notifications Feed Item" />
              </div>
            ) : visibleNotifications.length === 0 ? (
              <StudioEmptyState
                title="Inbox Caught Up"
                description="No notifications match your active filters."
                actionLabel="Show All Notifications"
                onAction={() => {
                  setReadFilter('ALL');
                  setCategoryFilter('ALL');
                }}
              />
            ) : (
              <div className="space-y-3">
                {visibleNotifications.map((item) => (
                  <article
                    key={item.id}
                    aria-label={`Notification ${item.title}`}
                    className={`glass-panel rounded-xl p-4 space-y-2 border transition-colors ${
                      item.isRead
                        ? 'border-studio-border-subtle opacity-80'
                        : 'border-studio-accent-cyan/50 bg-studio-accent-cyan/5'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start space-x-2.5">
                        {getSeverityIcon(item.severity)}
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h2 className="text-sm font-semibold text-studio-text-primary">
                              {item.title}
                            </h2>
                            <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-studio-surface-2 text-studio-text-secondary">
                              {item.category}
                            </span>
                            {!item.isRead && (
                              <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-studio-accent-amber/15 text-studio-accent-amber">
                                Unread
                              </span>
                            )}
                            {item.emailDispatched && (
                              <span className="inline-flex items-center space-x-1 text-[10px] font-mono px-2 py-0.5 rounded bg-studio-accent-emerald/10 text-studio-accent-emerald">
                                <Mail className="w-3 h-3" />
                                <span>Emailed</span>
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-studio-text-secondary leading-relaxed">
                            {item.message}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {!item.isRead && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleMarkRead(item)}
                            className="px-2.5 py-1 rounded-lg bg-studio-surface-2 hover:bg-studio-accent-cyan/15 border border-studio-border-medium text-[11px] font-semibold text-studio-accent-cyan"
                          >
                            Mark Read
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isBusy}
                          aria-label={`Dismiss ${item.title}`}
                          onClick={() => void handleDismiss(item)}
                          className="p-1.5 rounded-lg bg-studio-surface-2 hover:bg-studio-accent-red/15 text-studio-text-muted hover:text-studio-accent-red border border-studio-border-medium"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {item.actionUrl && (
                      <div className="pl-6">
                        <Link
                          to={item.actionUrl}
                          className="text-xs font-mono text-studio-accent-cyan hover:underline"
                        >
                          Open related view →
                        </Link>
                      </div>
                    )}
                  </article>
                ))}
              </div>
            )}
          </div>

          {/* Delivery Preferences */}
          <aside className="lg:col-span-4 glass-panel rounded-xl p-5 border border-studio-border-medium">
            <form
              onSubmit={(e) => void handleSavePrefs(e)}
              aria-label="Notification Delivery Preferences"
              className="space-y-4"
            >
              <h2 className="text-sm font-semibold flex items-center space-x-2">
                <Settings2 className="w-4 h-4 text-studio-accent-cyan" />
                <span>Delivery Preferences</span>
              </h2>

              <label className="flex items-center justify-between text-xs cursor-pointer p-2.5 rounded-lg bg-studio-surface-2 border border-studio-border-subtle">
                <span>Enable In-App Realtime Feed</span>
                <input
                  type="checkbox"
                  aria-label="Enable in-app alerts"
                  checked={inAppEnabled}
                  onChange={(e) => setInAppEnabled(e.target.checked)}
                />
              </label>

              <label className="flex items-center justify-between text-xs cursor-pointer p-2.5 rounded-lg bg-studio-surface-2 border border-studio-border-subtle">
                <span>Enable Email Alert Dispatch</span>
                <input
                  type="checkbox"
                  aria-label="Enable email alerts"
                  checked={emailEnabled}
                  onChange={(e) => setEmailEnabled(e.target.checked)}
                />
              </label>

              <div className="space-y-1">
                <label className="text-xs font-medium text-studio-text-secondary block">
                  Alert Recipient Email
                </label>
                <input
                  type="email"
                  aria-label="Alert recipient email"
                  value={recipientEmail}
                  onChange={(e) => setRecipientEmail(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-studio-text-secondary block">
                  Email Digest Frequency
                </label>
                <select
                  aria-label="Email digest frequency"
                  value={digestFrequency}
                  onChange={(e) =>
                    setDigestFrequency(e.target.value as NotificationDigestFrequency)
                  }
                  className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary"
                >
                  <option value="INSTANT">INSTANT (Real-time critical alerts)</option>
                  <option value="DAILY">DAILY (Morning digest)</option>
                  <option value="WEEKLY">WEEKLY (Monday summary)</option>
                </select>
              </div>

              <button
                type="submit"
                disabled={isBusy}
                className="w-full px-4 py-2 rounded-lg bg-studio-accent-cyan text-studio-bg-primary text-xs font-semibold hover:opacity-90"
              >
                Save Preferences
              </button>
            </form>
          </aside>
        </div>
      </main>
    </div>
  );
};
