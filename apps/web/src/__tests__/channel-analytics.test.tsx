import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../App';
import {
  ChannelAnalyticsPage,
  DEFAULT_ANALYTICS_VIDEOS,
} from '../pages/ChannelAnalyticsPage';
import { useChannelStore } from '../stores/channel.store';

describe('Phase 84: Channel Analytics Overview UI (/analytics)', () => {
  beforeEach(() => {
    useChannelStore.getState().resetChannels();
  });

  it('renders /analytics route, switches 7D/28D/90D windows, and syncs with TopNav ChannelSwitcher', async () => {
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={['/analytics']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    expect(
      screen.getByRole('heading', { level: 1, name: /Channel Analytics Overview/i }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Channel Analytics KPIs')).toHaveTextContent(
      '592,600',
    );
    expect(screen.getByLabelText('Daily Views Trend')).toBeInTheDocument();
    expect(screen.getByLabelText('Top Performing Videos')).toHaveTextContent(
      'YouTube Quota Circuit Breaker Architecture',
    );

    await user.click(screen.getByRole('button', { name: '7D' }));
    expect(screen.getByLabelText('Channel Analytics KPIs')).toHaveTextContent(
      'Views (7D)',
    );
    expect(screen.getByLabelText('Channel Analytics KPIs')).toHaveTextContent(
      '165,928',
    );

    // Filter to Shorts channel via TopNav ChannelSwitcher
    await user.click(screen.getByRole('button', { name: 'Global Channel Switcher' }));
    await user.click(screen.getByRole('option', { name: /Creator Lab Shorts/i }));
    expect(screen.getByLabelText('Top Performing Videos')).toHaveTextContent(
      '60s n8n HMAC Webhook Signing Tip',
    );
    expect(screen.getByLabelText('Top Performing Videos')).not.toHaveTextContent(
      'Resumable Chunked Upload Guide 2026',
    );
  });

  it('invokes window callback, sorts top videos, and runs AI Channel Diagnosis', async () => {
    const user = userEvent.setup();
    const onWindowChange = vi.fn();
    const onRunAiDiagnosis = vi.fn(
      async () => 'Architecture long-form tutorials drive 55% higher watch time.',
    );

    render(
      <MemoryRouter initialEntries={['/analytics']}>
        <ChannelAnalyticsPage
          initialVideos={DEFAULT_ANALYTICS_VIDEOS}
          onWindowChange={onWindowChange}
          onRunAiDiagnosis={onRunAiDiagnosis}
        />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole('button', { name: '90D' }));
    expect(onWindowChange).toHaveBeenCalledWith('90D');

    await user.selectOptions(screen.getByLabelText('Sort top videos'), 'watchTime');
    const firstDataRow = screen.getAllByRole('row')[1];
    expect(firstDataRow).toHaveTextContent(
      'YouTube Quota Circuit Breaker Architecture',
    );

    await user.click(
      screen.getByRole('button', { name: /AI Channel Diagnosis/i }),
    );
    expect(onRunAiDiagnosis).toHaveBeenCalledWith(
      expect.objectContaining({
        channelId: 'ALL',
        window: '90D',
      }),
    );
    expect(
      screen.getByLabelText('AI Channel Diagnosis Result'),
    ).toHaveTextContent(
      'Architecture long-form tutorials drive 55% higher watch time.',
    );
  });
});
