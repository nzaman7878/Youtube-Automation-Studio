import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../App';
import {
  DEFAULT_VIDEO_RETENTION_SEEDS,
  VideoAnalyticsPage,
} from '../pages/VideoAnalyticsPage';
import { useChannelStore } from '../stores/channel.store';

describe('Phase 85: Video-Level Retention & Audience Analytics UI (/analytics/videos/:videoId)', () => {
  beforeEach(() => {
    useChannelStore.getState().resetChannels();
  });

  it('navigates from Channel Analytics top videos to /analytics/videos/:videoId and renders retention curve, drop-offs, and traffic sources', async () => {
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={['/analytics']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    await user.click(
      screen.getByRole('link', { name: 'Resumable Chunked Upload Guide 2026' }),
    );

    expect(
      screen.getByRole('heading', {
        level: 1,
        name: /Video Retention & Audience Analytics/i,
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('img', {
        name: 'Retention curve SVG for Resumable Chunked Upload Guide 2026',
      }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Key Drop-Off Segments')).toHaveTextContent(
      'Opening Hook Transition',
    );
    expect(screen.getByLabelText('Traffic Sources Breakdown')).toHaveTextContent(
      'YouTube Search',
    );
  });

  it('switches target videos, changes 7D/90D window, and runs AI Retention Diagnosis', async () => {
    const user = userEvent.setup();
    const onRunRetentionDiagnosis = vi.fn(
      async () => 'Hook hold is strong at 78%; trim transition latency at 72s.',
    );

    render(
      <MemoryRouter initialEntries={['/analytics/videos/vid-ana-1']}>
        <VideoAnalyticsPage
          initialVideos={DEFAULT_VIDEO_RETENTION_SEEDS}
          onRunRetentionDiagnosis={onRunRetentionDiagnosis}
        />
      </MemoryRouter>,
    );

    expect(screen.getByLabelText('Video Analytics KPIs')).toHaveTextContent('184,200');

    await user.click(screen.getByRole('button', { name: '7D' }));
    expect(screen.getByLabelText('Video Analytics KPIs')).toHaveTextContent('51,576');

    await user.selectOptions(
      screen.getByLabelText('Select video analytics target'),
      'vid-ana-3',
    );
    expect(
      screen.getByRole('img', {
        name: 'Retention curve SVG for 60s n8n HMAC Webhook Signing Tip',
      }),
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole('button', { name: /AI Retention Diagnosis/i }),
    );
    expect(onRunRetentionDiagnosis).toHaveBeenCalledWith(
      expect.objectContaining({
        videoId: 'vid-ana-3',
        window: '7D',
      }),
    );
    expect(
      screen.getByLabelText('AI Retention Diagnosis Result'),
    ).toHaveTextContent(
      'Hook hold is strong at 78%; trim transition latency at 72s.',
    );
  });
});
