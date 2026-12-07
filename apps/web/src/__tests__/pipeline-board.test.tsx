import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { PrivacyStatus, VideoPipelineStatus } from '@yt-studio/shared';
import { AppRoutes } from '../App';
import {
  DEFAULT_DEMO_PIPELINE_CARDS,
  PipelineBoardPage,
  type PipelineBoardCardView,
} from '../pages/PipelineBoardPage';
import { useChannelStore } from '../stores/channel.store';

describe('Phase 77: Content Pipeline Kanban Board UI', () => {
  beforeEach(() => {
    useChannelStore.getState().resetChannels();
  });

  it('renders /pipeline Kanban columns, filters by search and TopNav ChannelSwitcher', async () => {
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={['/pipeline']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    expect(
      screen.getByRole('heading', {
        level: 1,
        name: /Content Pipeline Kanban Board/i,
      }),
    ).toBeInTheDocument();

    expect(screen.getByLabelText('Ideas Column')).toHaveTextContent(
      'LangGraph Multi-Agent Orchestration in TypeScript',
    );
    expect(screen.getByLabelText('Scripting Column')).toHaveTextContent(
      'YouTube Quota Circuit Breaker Architecture',
    );
    expect(screen.getByLabelText('SEO Review Column')).toHaveTextContent(
      '60s n8n HMAC Webhook Signing Tip',
    );

    // Search filter narrows cards cleanly
    await user.type(screen.getByLabelText('Search pipeline cards'), 'Circuit Breaker');
    expect(screen.getByLabelText('Scripting Column')).toHaveTextContent(
      'YouTube Quota Circuit Breaker Architecture',
    );
    expect(screen.getByLabelText('Ideas Column')).not.toHaveTextContent(
      'LangGraph Multi-Agent Orchestration',
    );

    await user.clear(screen.getByLabelText('Search pipeline cards'));

    // Switching TopNav channel filter updates Kanban cards synchronously
    await user.click(screen.getByRole('button', { name: /Global Channel Switcher/i }));
    const listbox = screen.getByRole('listbox', { name: /Workspace Channels/i });
    await user.click(within(listbox).getByRole('option', { name: /Creator Lab Shorts/i }));

    expect(screen.getByLabelText('SEO Review Column')).toHaveTextContent(
      '60s n8n HMAC Webhook Signing Tip',
    );
    expect(screen.getByLabelText('Scripting Column')).not.toHaveTextContent(
      'YouTube Quota Circuit Breaker Architecture',
    );
  });

  it('creates a new Kanban card, transitions cards across columns, and blocks unpublished move to PUBLISHED', async () => {
    const user = userEvent.setup();

    const onCreateCard = vi.fn(
      async (input): Promise<PipelineBoardCardView> => ({
        id: 'vid-created-77',
        channelId: input.channelId,
        channelTitle: 'Creator Lab Main',
        title: input.title,
        status: input.status,
        privacyStatus: PrivacyStatus.PRIVATE,
        tags: [],
      }),
    );

    const onMoveCardStage = vi.fn(async () => undefined);

    render(
      <MemoryRouter initialEntries={['/pipeline']}>
        <PipelineBoardPage
          initialCards={DEFAULT_DEMO_PIPELINE_CARDS}
          onCreateCard={onCreateCard}
          onMoveCardStage={onMoveCardStage}
        />
      </MemoryRouter>,
    );

    // Create a new card in Research stage
    await user.click(screen.getByRole('button', { name: /New Video Card/i }));
    await user.type(screen.getByLabelText(/Video Title/i), 'Redis Streams Realtime SSE Deep Dive');
    await user.selectOptions(
      screen.getByLabelText(/Initial Stage/i),
      VideoPipelineStatus.RESEARCH,
    );
    await user.click(screen.getByRole('button', { name: /Add Card/i }));

    expect(onCreateCard).toHaveBeenCalledWith({
      channelId: 'ch-demo-1',
      title: 'Redis Streams Realtime SSE Deep Dive',
      description: undefined,
      status: VideoPipelineStatus.RESEARCH,
    });
    expect(screen.getByLabelText('Research Column')).toHaveTextContent(
      'Redis Streams Realtime SSE Deep Dive',
    );

    // Move created card to Scripting via Next button
    await user.click(
      screen.getByRole('button', {
        name: /Advance Redis Streams Realtime SSE Deep Dive/i,
      }),
    );
    expect(onMoveCardStage).toHaveBeenCalledWith(
      'vid-created-77',
      VideoPipelineStatus.SCRIPTING,
    );
    expect(screen.getByLabelText('Scripting Column')).toHaveTextContent(
      'Redis Streams Realtime SSE Deep Dive',
    );

    // Attempting to move un-uploaded card directly to Published shows guardrail alert
    await user.selectOptions(
      screen.getByLabelText('Stage for Redis Streams Realtime SSE Deep Dive'),
      VideoPipelineStatus.PUBLISHED,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      /before uploading to YouTube/i,
    );
    expect(onMoveCardStage).toHaveBeenCalledTimes(1);
  });
});
