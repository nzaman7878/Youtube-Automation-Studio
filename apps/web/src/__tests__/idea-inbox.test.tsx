import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { VideoPipelineStatus } from '@yt-studio/shared';
import { AppRoutes } from '../App';
import {
  DEFAULT_DEMO_IDEA_INBOX,
  IdeaInboxPage,
  type IdeaInboxItemView,
} from '../pages/IdeaInboxPage';
import { useChannelStore } from '../stores/channel.store';

describe('Phase 78: Idea Inbox & Scoring UI', () => {
  beforeEach(() => {
    useChannelStore.getState().resetChannels();
  });

  it('renders /ideas route sorted by composite score with format/score filtering and interactive scoring sliders', async () => {
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={['/ideas']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    expect(
      screen.getByRole('heading', { level: 1, name: /Idea Inbox & Viral Scoring/i }),
    ).toBeInTheDocument();
    expect(screen.getByText('Ranked Ideas (3)')).toBeInTheDocument();
    expect(screen.getByLabelText('Idea Scoring Inspector')).toHaveTextContent('90');

    // Format filter narrows list to SHORTS
    await user.click(screen.getByRole('button', { name: 'SHORTS' }));
    expect(screen.getByText('Ranked Ideas (1)')).toBeInTheDocument();
    expect(screen.getByLabelText('Idea Scoring Inspector')).toHaveTextContent(
      'Stop Unsigned Webhooks in 45 Seconds',
    );

    await user.click(screen.getByRole('button', { name: 'ALL' }));
    await user.selectOptions(screen.getByLabelText('Minimum Score'), '90');
    expect(screen.getByText('Ranked Ideas (1)')).toBeInTheDocument();

    // Adjusting Curiosity slider down updates composite score dynamically
    await user.selectOptions(screen.getByLabelText('Minimum Score'), '0');
    const curiositySlider = screen.getByLabelText(/Curiosity Score/i);
    fireEvent.change(curiositySlider, { target: { value: '40' } });
    expect(screen.getByLabelText('Idea Scoring Inspector')).toHaveTextContent('77');
  });

  it('generates scored ideas, adds manual idea cards, promotes selected concept to pipeline, and archives', async () => {
    const user = userEvent.setup();

    const onGenerateIdeas = vi.fn(
      async (): Promise<IdeaInboxItemView[]> => [
        {
          id: 'idea-generated-78',
          channelId: 'ch-demo-1',
          topic: 'PostgreSQL Indexing',
          titleHook: 'B-Tree vs GIN Indexes Benchmark at 100M Rows',
          premise: 'Compare query planner latency on high-write analytics tables.',
          targetFormat: 'LONG_FORM',
          curiosityScore: 95,
          demandScore: 92,
          noveltyScore: 90,
          ctrPotentialScore: 96,
          rationale: 'Top-ranked engineering benchmark hook.',
          suggestedKeywords: ['postgres', 'indexing'],
          recommended: true,
          createdAt: '2026-12-07T11:00:00.000Z',
        },
      ],
    );

    const onPromoteIdea = vi.fn(async () => undefined);

    render(
      <MemoryRouter initialEntries={['/ideas']}>
        <IdeaInboxPage
          initialIdeas={DEFAULT_DEMO_IDEA_INBOX}
          onGenerateIdeas={onGenerateIdeas}
          onPromoteIdea={onPromoteIdea}
        />
      </MemoryRouter>,
    );

    // Generate scored ideas via AI generator bar
    await user.type(screen.getByLabelText('Generate Topic'), 'PostgreSQL Indexing');
    await user.click(
      screen.getByRole('button', { name: /Generate Scored Ideas/i }),
    );
    expect(onGenerateIdeas).toHaveBeenCalledWith({
      topic: 'PostgreSQL Indexing',
      channelId: 'ch-demo-1',
      preferredFormat: 'LONG_FORM',
    });
    expect(screen.getByLabelText('Idea Scoring Inspector')).toHaveTextContent(
      'B-Tree vs GIN Indexes Benchmark at 100M Rows',
    );

    // Promote generated concept directly to SCRIPTING stage
    await user.selectOptions(
      screen.getByLabelText('Target Pipeline Stage'),
      VideoPipelineStatus.SCRIPTING,
    );
    await user.click(
      screen.getByRole('button', { name: /Promote to Pipeline/i }),
    );
    expect(onPromoteIdea).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: /Promoted to Pipeline/i })).toBeDisabled();

    // Add manual concept and archive it cleanly
    await user.click(screen.getByRole('button', { name: /Add Manual Idea/i }));
    await user.type(screen.getByLabelText('Title Hook'), 'Zero-Downtime Mongo Migrations');
    await user.type(
      screen.getByLabelText('Core Premise'),
      'Rolling expand-contract schema updates.',
    );
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByText('Ranked Ideas (5)')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Archive Idea/i }));
    expect(screen.getByText('Ranked Ideas (4)')).toBeInTheDocument();
  });
});
