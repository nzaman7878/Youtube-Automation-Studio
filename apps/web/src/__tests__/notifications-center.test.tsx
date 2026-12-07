import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../App';
import {
  DEFAULT_DEMO_NOTIFICATIONS,
  NotificationsCenterPage,
} from '../pages/NotificationsCenterPage';
import { useChannelStore } from '../stores/channel.store';

describe('Phase 88: Notifications Center UI (/notifications)', () => {
  beforeEach(() => {
    useChannelStore.getState().resetChannels();
  });

  it('renders /notifications route, filters unread/category, and links via TopNav Bell button', async () => {
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={['/']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole('link', { name: 'Notifications Center' }));

    expect(
      screen.getByRole('heading', { level: 1, name: /Notifications Center/i }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Notifications Summary')).toHaveTextContent(
      'Unread Alerts',
    );
    expect(
      screen.getByRole('article', {
        name: 'Notification YouTube Daily Quota at 82% Threshold',
      }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: /Unread Only/i }));
    expect(
      screen.queryByRole('article', {
        name: 'Notification New Flagged Comment Requires Review',
      }),
    ).not.toBeInTheDocument();

    await user.selectOptions(
      screen.getByLabelText('Filter notification category'),
      'QUOTA_ALERT',
    );
    expect(
      screen.getByRole('article', {
        name: 'Notification YouTube Daily Quota at 82% Threshold',
      }),
    ).toBeInTheDocument();
  });

  it('marks read, marks all read, dismisses alerts, saves email/in-app preferences, and dispatches test alert', async () => {
    const user = userEvent.setup();
    const onMarkRead = vi.fn(async () => undefined);
    const onMarkAllRead = vi.fn(async () => undefined);
    const onDismissNotification = vi.fn(async () => undefined);
    const onSavePreferences = vi.fn(async () => undefined);
    const onSendTestNotification = vi.fn(async () => undefined);

    render(
      <MemoryRouter initialEntries={['/notifications']}>
        <NotificationsCenterPage
          initialNotifications={DEFAULT_DEMO_NOTIFICATIONS}
          onMarkRead={onMarkRead}
          onMarkAllRead={onMarkAllRead}
          onDismissNotification={onDismissNotification}
          onSavePreferences={onSavePreferences}
          onSendTestNotification={onSendTestNotification}
        />
      </MemoryRouter>,
    );

    const quotaCard = screen.getByRole('article', {
      name: 'Notification YouTube Daily Quota at 82% Threshold',
    });
    await user.click(within(quotaCard).getByRole('button', { name: /Mark Read/i }));
    expect(onMarkRead).toHaveBeenCalledWith('notif-1');

    await user.click(screen.getByRole('button', { name: /Mark All Read/i }));
    expect(onMarkAllRead).toHaveBeenCalled();

    const emailInput = screen.getByLabelText('Alert recipient email');
    await user.clear(emailInput);
    await user.type(emailInput, 'ops-team@ytstudio.dev');
    await user.selectOptions(
      screen.getByLabelText('Email digest frequency'),
      'DAILY',
    );
    await user.click(screen.getByRole('button', { name: /Save Preferences/i }));
    expect(onSavePreferences).toHaveBeenCalledWith({
      inAppEnabled: true,
      emailEnabled: true,
      recipientEmail: 'ops-team@ytstudio.dev',
      digestFrequency: 'DAILY',
    });

    await user.click(screen.getByRole('button', { name: /Send Test Alert/i }));
    expect(onSendTestNotification).toHaveBeenCalledWith({
      deliverEmail: true,
      recipientEmail: 'ops-team@ytstudio.dev',
    });
    expect(
      screen.getByRole('article', { name: 'Notification Test Alert Verified' }),
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole('button', {
        name: 'Dismiss YouTube Daily Quota at 82% Threshold',
      }),
    );
    expect(onDismissNotification).toHaveBeenCalledWith('notif-1');
  });
});
