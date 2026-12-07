import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { ABTestType } from '@yt-studio/shared';
import { AppRoutes } from '../App';
import {
  ABTestingPage,
  DEFAULT_AB_TEST_VIDEOS,
  DEFAULT_DEMO_AB_TESTS,
} from '../pages/ABTestingPage';
import { useChannelStore } from '../stores/channel.store';

describe('Phase 86: Title & Thumbnail A/B Testing UI (/ab-tests)', () => {
  beforeEach(() => {
    useChannelStore.getState().resetChannels();
  });

  it('renders /ab-tests route, filters by status/search and TopNav ChannelSwitcher', async () => {
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={['/ab-tests']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    expect(
      screen.getByRole('heading', {
        level: 1,
        name: /Title & Thumbnail A\/B Testing/i,
      }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('A/B Experiments Summary')).toHaveTextContent(
      'Active Running Tests',
    );
    expect(
      screen.getByRole('article', {
        name: 'Experiment for YouTube Quota Circuit Breaker Architecture',
      }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'CONCLUDED' }));
    expect(
      screen.getByRole('article', {
        name: 'Experiment for 60s n8n HMAC Webhook Signing Tip',
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('article', {
        name: 'Experiment for YouTube Quota Circuit Breaker Architecture',
      }),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'ALL' }));
    await user.click(screen.getByRole('button', { name: 'Global Channel Switcher' }));
    await user.click(screen.getByRole('option', { name: /Creator Lab Main/i }));
    expect(
      screen.queryByRole('article', {
        name: 'Experiment for 60s n8n HMAC Webhook Signing Tip',
      }),
    ).not.toBeInTheDocument();
  });

  it('validates & creates new A/B test, starts it, rotates variants, and declares winner', async () => {
    const user = userEvent.setup();
    const onCreateTest = vi.fn(async () => undefined);
    const onStartTest = vi.fn(async () => undefined);
    const onRotateVariant = vi.fn(async () => undefined);
    const onConcludeTest = vi.fn(async () => undefined);

    render(
      <MemoryRouter initialEntries={['/ab-tests']}>
        <ABTestingPage
          initialTests={DEFAULT_DEMO_AB_TESTS}
          targetVideos={DEFAULT_AB_TEST_VIDEOS}
          onCreateTest={onCreateTest}
          onStartTest={onStartTest}
          onRotateVariant={onRotateVariant}
          onConcludeTest={onConcludeTest}
        />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole('button', { name: /New Experiment/i }));
    await user.click(screen.getByRole('button', { name: /Save Experiment/i }));
    expect(screen.getByRole('alert')).toHaveTextContent(/require titles/i);

    await user.selectOptions(
      screen.getByLabelText('Target experiment video'),
      'vid-ana-2',
    );
    await user.type(
      screen.getByLabelText('Variant A title'),
      'Resumable Chunked Upload Guide 2026',
    );
    await user.type(
      screen.getByLabelText('Variant B title'),
      'Zero-Fail 256GB YouTube Resumable Uploads',
    );
    await user.click(screen.getByRole('button', { name: /Save Experiment/i }));

    expect(onCreateTest).toHaveBeenCalledWith(
      expect.objectContaining({
        channelId: 'ch-demo-1',
        videoId: 'vid-ana-2',
        testType: ABTestType.TITLE,
      }),
    );

    const newCard = screen.getByRole('article', {
      name: 'Experiment for Resumable Chunked Upload Guide 2026',
    });
    await user.click(
      within(newCard).getByRole('button', { name: /Start Experiment/i }),
    );
    expect(onStartTest).toHaveBeenCalled();

    await user.click(
      within(newCard).getByRole('button', { name: /Rotate Active Variant/i }),
    );
    expect(onRotateVariant).toHaveBeenCalled();

    const runningCard = screen.getByRole('article', {
      name: 'Experiment for YouTube Quota Circuit Breaker Architecture',
    });
    await user.click(
      within(runningCard).getByRole('button', { name: /Declare Winner & Apply/i }),
    );
    expect(onConcludeTest).toHaveBeenCalledWith('ab-1', 'var-b1');
  });
});
