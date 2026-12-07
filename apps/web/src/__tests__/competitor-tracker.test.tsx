import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../App';
import {
  CompetitorTrackerPage,
  DEFAULT_DEMO_COMPETITORS,
} from '../pages/CompetitorTrackerPage';
import { useChannelStore } from '../stores/channel.store';

describe('Phase 87: Competitor Tracker UI (/competitors)', () => {
  beforeEach(() => {
    useChannelStore.getState().resetChannels();
  });

  it('renders /competitors route, filters by niche/search, and syncs with TopNav ChannelSwitcher', async () => {
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={['/competitors']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    expect(
      screen.getByRole('heading', { level: 1, name: /Competitor Tracker/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByLabelText('Competitor Benchmark Summary'),
    ).toHaveTextContent('Tracked Competitors');
    expect(screen.getByLabelText('Breakout Outlier Uploads')).toHaveTextContent(
      'Why Token Buckets Fail Without Lua Atomicity',
    );

    await user.selectOptions(
      screen.getByLabelText('Filter competitor niche tag'),
      'n8n',
    );
    expect(
      screen.getByRole('article', { name: 'Competitor Workflow Minute' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('article', { name: 'Competitor ByteScale Architecture' }),
    ).not.toBeInTheDocument();

    await user.selectOptions(
      screen.getByLabelText('Filter competitor niche tag'),
      'ALL',
    );
    await user.click(screen.getByRole('button', { name: 'Global Channel Switcher' }));
    await user.click(screen.getByRole('option', { name: /Creator Lab Main/i }));
    expect(
      screen.getByRole('article', { name: 'Competitor ByteScale Architecture' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('article', { name: 'Competitor Workflow Minute' }),
    ).not.toBeInTheDocument();
  });

  it('tracks a new competitor, syncs snapshot, generates AI gap brief, and removes competitor', async () => {
    const user = userEvent.setup();
    const onTrackCompetitor = vi.fn(async () => undefined);
    const onSyncCompetitor = vi.fn(async () => undefined);
    const onRemoveCompetitor = vi.fn(async () => undefined);
    const onGenerateGapBrief = vi.fn(
      async () => 'Publish a 10-minute Redis Lua rate limiter teardown.',
    );

    render(
      <MemoryRouter initialEntries={['/competitors']}>
        <CompetitorTrackerPage
          initialCompetitors={DEFAULT_DEMO_COMPETITORS}
          onTrackCompetitor={onTrackCompetitor}
          onSyncCompetitor={onSyncCompetitor}
          onRemoveCompetitor={onRemoveCompetitor}
          onGenerateGapBrief={onGenerateGapBrief}
        />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole('button', { name: /Track Competitor/i }));
    await user.type(
      screen.getByLabelText('Competitor YouTube channel ID'),
      'UC_CLOUD_DEV',
    );
    await user.type(
      screen.getByLabelText('Competitor title'),
      'Cloud Engineering Daily',
    );
    await user.type(screen.getByLabelText('Competitor handle'), '@cloudeng');
    await user.type(
      screen.getByLabelText('Competitor niche tags'),
      'architecture,kubernetes',
    );
    await user.click(screen.getByRole('button', { name: /Save Competitor/i }));

    expect(onTrackCompetitor).toHaveBeenCalledWith(
      expect.objectContaining({
        youtubeChannelId: 'UC_CLOUD_DEV',
        title: 'Cloud Engineering Daily',
        nicheTags: ['architecture', 'kubernetes'],
      }),
    );

    const newCard = screen.getByRole('article', {
      name: 'Competitor Cloud Engineering Daily',
    });
    await user.click(
      within(newCard).getByRole('button', { name: /Sync Snapshot/i }),
    );
    expect(onSyncCompetitor).toHaveBeenCalled();

    await user.click(
      screen.getByRole('button', { name: /AI Breakout Gap Brief/i }),
    );
    expect(screen.getByLabelText('Breakout Gap Brief')).toHaveTextContent(
      'Publish a 10-minute Redis Lua rate limiter teardown.',
    );

    await user.click(
      within(newCard).getByRole('button', { name: 'Remove Cloud Engineering Daily' }),
    );
    expect(onRemoveCompetitor).toHaveBeenCalled();
    expect(
      screen.queryByRole('article', { name: 'Competitor Cloud Engineering Daily' }),
    ).not.toBeInTheDocument();
  });
});
