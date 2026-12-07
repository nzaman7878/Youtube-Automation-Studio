import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { YOUTUBE_THUMBNAIL_MAX_BYTES } from '@yt-studio/shared';
import { AppRoutes } from '../App';
import {
  AssetManagerPage,
  DEFAULT_DEMO_ASSET_VIDEOS,
  DEFAULT_DEMO_ASSETS,
} from '../pages/AssetManagerPage';
import { useChannelStore } from '../stores/channel.store';

describe('Phase 80: Asset Manager & Thumbnails UI', () => {
  beforeEach(() => {
    useChannelStore.getState().resetChannels();
  });

  it('renders /assets route with summary cards, kind tabs, and search filtering', async () => {
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={['/assets']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    expect(
      screen.getByRole('heading', { level: 1, name: /Asset Manager/i }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Storage summary')).toHaveTextContent('Total Assets');
    expect(
      screen.getByRole('article', { name: 'Asset quota-circuit-breaker-thumb.png' }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: /Captions \(\.srt\)/i }));
    expect(
      screen.getByRole('article', { name: 'Asset quota-circuit-breaker-en.srt' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('article', { name: 'Asset quota-circuit-breaker-thumb.png' }),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: /^All \(/i }));
    await user.type(screen.getByLabelText('Search assets'), 'resumable');
    expect(
      screen.getByRole('article', { name: 'Asset resumable-upload-master-1080p.mp4' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('article', { name: 'Asset quota-circuit-breaker-en.srt' }),
    ).not.toBeInTheDocument();
  });

  it('validates YouTube 2 MiB thumbnail guardrail, creates an asset, attaches it, and deletes it', async () => {
    const user = userEvent.setup();
    const onCreateAsset = vi.fn(async () => undefined);
    const onAttachAsset = vi.fn(async () => undefined);
    const onDeleteAsset = vi.fn(async () => undefined);

    render(
      <MemoryRouter initialEntries={['/assets']}>
        <AssetManagerPage
          initialAssets={DEFAULT_DEMO_ASSETS}
          targetVideos={DEFAULT_DEMO_ASSET_VIDEOS}
          onCreateAsset={onCreateAsset}
          onAttachAsset={onAttachAsset}
          onDeleteAsset={onDeleteAsset}
        />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole('button', { name: /Register Asset/i }));

    await user.type(screen.getByLabelText('Asset filename'), 'oversized-thumb.png');
    const sizeInput = screen.getByLabelText('Asset size bytes');
    await user.clear(sizeInput);
    await user.type(sizeInput, String(YOUTUBE_THUMBNAIL_MAX_BYTES + 10));
    await user.click(screen.getByRole('button', { name: /Save Asset/i }));

    expect(screen.getByRole('alert')).toHaveTextContent(/2 MiB YouTube limit/i);
    expect(onCreateAsset).not.toHaveBeenCalled();

    await user.clear(sizeInput);
    await user.type(sizeInput, '524288');
    await user.click(screen.getByRole('button', { name: /Save Asset/i }));

    expect(onCreateAsset).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'THUMBNAIL',
        filename: 'oversized-thumb.png',
        mimeType: 'image/png',
        sizeBytes: 524288,
      }),
    );

    const card = screen.getByRole('article', { name: 'Asset oversized-thumb.png' });
    await user.selectOptions(
      within(card).getByLabelText('Target video for oversized-thumb.png'),
      'vid-kanban-1',
    );
    await user.click(within(card).getByRole('button', { name: /Attach/i }));

    expect(onAttachAsset).toHaveBeenCalledWith(expect.any(String), 'vid-kanban-1');
    expect(card).toHaveTextContent('Linked to: Resumable Chunked Upload Guide 2026');

    await user.click(within(card).getByRole('button', { name: 'Delete oversized-thumb.png' }));
    expect(onDeleteAsset).toHaveBeenCalled();
    expect(
      screen.queryByRole('article', { name: 'Asset oversized-thumb.png' }),
    ).not.toBeInTheDocument();
  });
});
