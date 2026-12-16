import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DocsToc } from '../components/docs/DocsToc';
import { DEFAULT_STUDIO_CHANNELS, useChannelStore } from '../stores/channel.store';

describe('Zustand channel store & DocsToc unit tests', () => {
  afterEach(() => {
    useChannelStore.getState().resetChannels();
    vi.unstubAllGlobals();
  });

  it('manages channel selection, additions, default flags, and reset cleanly in useChannelStore', () => {
    const store = useChannelStore.getState();
    expect(store.selectedChannelId).toBe('ALL');
    expect(store.channels).toHaveLength(DEFAULT_STUDIO_CHANNELS.length);

    store.selectChannel('ch-demo-2');
    expect(useChannelStore.getState().selectedChannelId).toBe('ch-demo-2');

    store.setChannels([DEFAULT_STUDIO_CHANNELS[0]!]);
    expect(useChannelStore.getState().selectedChannelId).toBe('ALL');

    store.addConnectedChannel(
      {
        id: 'ch-new-9',
        youtubeChannelId: 'UCnewChannel09',
        title: 'Creator Lab Podcasts',
        subscriberCount: 5100,
        viewCount: 98000,
        videoCount: 14,
        syncStatus: 'IDLE',
        isDefault: false,
        isActive: true,
      },
      { select: true, setAsDefault: true },
    );

    const updated = useChannelStore.getState();
    expect(updated.selectedChannelId).toBe('ch-new-9');
    expect(updated.channels.find((c) => c.id === 'ch-new-9')?.isDefault).toBe(true);
    expect(updated.channels.find((c) => c.id === 'ch-demo-1')?.isDefault).toBe(false);

    updated.markDefaultChannel('ch-demo-1');
    expect(
      useChannelStore.getState().channels.find((c) => c.id === 'ch-demo-1')?.isDefault,
    ).toBe(true);
  });

  it('renders DocsToc empty state, observes heading intersections, and updates active link on click', () => {
    const { rerender } = render(<DocsToc headings={[]} />);
    expect(screen.getByText('No sub-headings in this document.')).toBeInTheDocument();

    const observe = vi.fn();
    const disconnect = vi.fn();
    const holder: { cb?: (entries: Partial<IntersectionObserverEntry>[]) => void } = {};
    class MockIntersectionObserver {
      constructor(cb: (entries: Partial<IntersectionObserverEntry>[]) => void) {
        holder.cb = cb;
      }
      public observe = observe;
      public disconnect = disconnect;
    }
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);

    const h2 = document.createElement('h2');
    h2.id = 'overview';
    const h3 = document.createElement('h3');
    h3.id = 'deep-dive';
    document.body.append(h2, h3);

    rerender(
      <DocsToc
        headings={[
          { id: 'overview', text: 'Overview', level: 2 },
          { id: 'deep-dive', text: 'Deep Dive', level: 3 },
        ]}
      />,
    );

    expect(observe).toHaveBeenCalledTimes(2);
    act(() => {
      holder.cb?.([{ isIntersecting: true, target: h3 }]);
    });

    const overviewLink = screen.getByRole('link', { name: 'Overview' });
    fireEvent.click(overviewLink);
    expect(overviewLink.className).toContain('text-studio-accent-red');

    h2.remove();
    h3.remove();
  });
});
