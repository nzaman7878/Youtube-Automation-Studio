import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../App';
import {
  DEFAULT_DEMO_SCRIPT_DRAFTS,
  ScriptEditorPage,
} from '../pages/ScriptEditorPage';
import { useChannelStore } from '../stores/channel.store';

describe('Phase 79: Script Editor & AI Co-Writer UI', () => {
  beforeEach(() => {
    useChannelStore.getState().resetChannels();
  });

  it('renders /scripts route with timing metrics, section editing, and B-roll cues', async () => {
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={['/scripts']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    expect(
      screen.getByRole('heading', { level: 1, name: /Script Editor & AI Co-Writer/i }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Script Timing Metrics')).toHaveTextContent('Words');
    expect(screen.getByText('Body Sections (2)')).toBeInTheDocument();

    // Add a new body section
    await user.click(screen.getByRole('button', { name: /Add Section/i }));
    expect(screen.getByText('Body Sections (3)')).toBeInTheDocument();

    // Add a B-roll cue
    await user.type(screen.getByLabelText('New B-Roll Cue'), 'Cloudflare worker latency graph');
    await user.click(screen.getByRole('button', { name: 'Add Cue' }));
    expect(screen.getByLabelText('B-Roll Cues')).toHaveTextContent(
      'Cloudflare worker latency graph',
    );
  });

  it('invokes AI script generation, hook rewrite, section tighten, and save draft callbacks', async () => {
    const user = userEvent.setup();

    const onGenerateAiScript = vi.fn(async () => ({
      openingHook: 'AI generated crisp opening hook with strong curiosity.',
    }));
    const onAiAssist = vi.fn(async (input) => {
      if (input.mode === 'REWRITE_HOOK') return 'Punchy 10-second rewritten AI hook.';
      return 'Tightened crisp body narration sentence.';
    });
    const onSaveScript = vi.fn(async () => undefined);

    render(
      <MemoryRouter initialEntries={['/scripts']}>
        <ScriptEditorPage
          initialDrafts={DEFAULT_DEMO_SCRIPT_DRAFTS}
          onGenerateAiScript={onGenerateAiScript}
          onAiAssist={onAiAssist}
          onSaveScript={onSaveScript}
        />
      </MemoryRouter>,
    );

    // Full AI script generation
    await user.type(screen.getByLabelText('Script AI Outline'), 'Focus on Redis Lua atomicity');
    await user.click(screen.getByRole('button', { name: /Generate AI Script/i }));
    expect(onGenerateAiScript).toHaveBeenCalledWith({
      videoId: 'vid-kanban-2',
      channelId: 'ch-demo-1',
      title: 'YouTube Quota Circuit Breaker Architecture',
      outline: 'Focus on Redis Lua atomicity',
      targetMinutes: 8,
    });
    expect(screen.getByLabelText('Opening Hook')).toHaveValue(
      'AI generated crisp opening hook with strong curiosity.',
    );

    // AI hook rewrite & AI tighten section
    await user.click(screen.getByRole('button', { name: /AI Rewrite Hook/i }));
    expect(onAiAssist).toHaveBeenCalledWith(
      expect.objectContaining({ mode: 'REWRITE_HOOK', videoId: 'vid-kanban-2' }),
    );
    expect(screen.getByLabelText('Opening Hook')).toHaveValue(
      'Punchy 10-second rewritten AI hook.',
    );

    await user.click(screen.getByRole('button', { name: /AI Tighten Section 1/i }));
    expect(screen.getByLabelText('Section 1 Script')).toHaveValue(
      'Tightened crisp body narration sentence.',
    );

    // Save draft
    await user.click(screen.getByRole('button', { name: /Save Script Draft/i }));
    expect(onSaveScript).toHaveBeenCalledWith(
      'vid-kanban-2',
      expect.objectContaining({
        openingHook: 'Punchy 10-second rewritten AI hook.',
        advanceToScripting: true,
      }),
    );
    expect(screen.getByRole('status')).toHaveTextContent(/Saved script/i);
  });
});
