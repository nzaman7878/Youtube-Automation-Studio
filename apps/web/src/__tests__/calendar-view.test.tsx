import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../App';
import {
  CalendarPage,
  DEFAULT_CALENDAR_ANCHOR_DATE,
  DEFAULT_DEMO_CALENDAR_VIDEOS,
} from '../pages/CalendarPage';
import { useChannelStore } from '../stores/channel.store';

describe('Phase 82: Content Release Calendar & Drag-Reschedule UI (/calendar)', () => {
  beforeEach(() => {
    useChannelStore.getState().resetChannels();
  });

  it('renders /calendar route, switches 7d/14d views, navigates weeks, and filters by TopNav ChannelSwitcher', async () => {
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={['/calendar']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    expect(
      screen.getByRole('heading', { level: 1, name: /Content Release Calendar/i }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Calendar Summary')).toHaveTextContent(
      'Scheduled Releases',
    );
    expect(screen.getByLabelText('Day 2027-01-11')).toBeInTheDocument();
    expect(screen.queryByLabelText('Day 2027-01-19')).not.toBeInTheDocument();

    // Switch to 14-day sprint view
    await user.click(screen.getByRole('button', { name: /14-day sprint view/i }));
    expect(screen.getByLabelText('Day 2027-01-19')).toBeInTheDocument();

    // Switch back to 7-day view and advance window
    await user.click(screen.getByRole('button', { name: /7-day week view/i }));
    await user.click(screen.getByRole('button', { name: /Next calendar window/i }));
    expect(screen.getByLabelText('Day 2027-01-18')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Previous calendar window/i }));
    expect(screen.getByLabelText('Day 2027-01-12')).toBeInTheDocument();

    // Global TopNav ChannelSwitcher filter
    await user.click(screen.getByRole('button', { name: 'Global Channel Switcher' }));
    await user.click(screen.getByRole('option', { name: /Creator Lab Shorts/i }));
    expect(
      screen.getByRole('article', {
        name: 'Calendar video 60s n8n HMAC Webhook Signing Tip',
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('article', {
        name: 'Calendar video YouTube Quota Circuit Breaker Architecture',
      }),
    ).not.toBeInTheDocument();
  });

  it('supports drag-reschedule, guards against moving published public videos, cancels schedules, and auto-schedules via AI', async () => {
    const user = userEvent.setup();
    const onRescheduleVideo = vi.fn(async () => undefined);
    const onCancelSchedule = vi.fn(async () => undefined);
    const onSuggestAiSlots = vi.fn(async (ids: string[]) =>
      ids.map((id) => ({
        videoId: id,
        scheduledPublishTime: '2027-01-17T16:00:00.000Z',
      })),
    );

    render(
      <MemoryRouter initialEntries={['/calendar']}>
        <CalendarPage
          initialVideos={DEFAULT_DEMO_CALENDAR_VIDEOS}
          initialAnchorDate={DEFAULT_CALENDAR_ANCHOR_DATE}
          nowProvider={() => new Date('2026-12-07T00:00:00.000Z')}
          onRescheduleVideo={onRescheduleVideo}
          onCancelSchedule={onCancelSchedule}
          onSuggestAiSlots={onSuggestAiSlots}
        />
      </MemoryRouter>,
    );

    // Drag vid-cal-1 from Jan 12 to Jan 13
    const quotaCard = screen.getByRole('article', {
      name: 'Calendar video YouTube Quota Circuit Breaker Architecture',
    });
    const targetDay = screen.getByLabelText('Day 2027-01-13');

    const dataTransferPayload: Record<string, string> = {};
    const mockDataTransfer = {
      setData: (k: string, v: string) => {
        dataTransferPayload[k] = v;
      },
      getData: (k: string) => dataTransferPayload[k] ?? '',
    };

    fireEvent.dragStart(quotaCard, { dataTransfer: mockDataTransfer });
    fireEvent.dragOver(targetDay, { dataTransfer: mockDataTransfer });
    fireEvent.drop(targetDay, { dataTransfer: mockDataTransfer });

    await waitFor(() => {
      expect(onRescheduleVideo).toHaveBeenCalledWith(
        'vid-cal-1',
        '2027-01-13T16:00:00.000Z',
      );
      expect(
        within(targetDay).getByRole('article', {
          name: 'Calendar video YouTube Quota Circuit Breaker Architecture',
        }),
      ).toBeInTheDocument();
    });

    // Guard against dragging an already PUBLISHED public video
    const pubCard = screen.getByRole('article', {
      name: 'Calendar video Multi-Tenant RBAC Guardrail Breakdown',
    });
    const pubDataTransfer: Record<string, string> = {};
    const pubMockDT = {
      setData: (k: string, v: string) => {
        pubDataTransfer[k] = v;
      },
      getData: (k: string) => pubDataTransfer[k] ?? '',
    };

    fireEvent.dragStart(pubCard, { dataTransfer: pubMockDT });
    fireEvent.drop(targetDay, { dataTransfer: pubMockDT });
    expect(screen.getByRole('alert')).toHaveTextContent(/already publicly published/i);

    // AI auto-schedule unscheduled draft (vid-cal-5)
    await user.click(screen.getByRole('button', { name: /AI Auto-Schedule Ready/i }));
    expect(onSuggestAiSlots).toHaveBeenCalledWith(['vid-cal-5']);
    const jan17 = screen.getByLabelText('Day 2027-01-17');
    expect(
      within(jan17).getByRole('article', {
        name: 'Calendar video Prompt Registry Versioning Playbook',
      }),
    ).toBeInTheDocument();

    // Cancel schedule for vid-cal-2 -> moves back to Unscheduled Ready Queue
    await user.click(
      screen.getByRole('button', {
        name: 'Cancel schedule for Resumable Chunked Upload Guide 2026',
      }),
    );
    expect(onCancelSchedule).toHaveBeenCalledWith('vid-cal-2');
    expect(
      within(screen.getByLabelText('Unscheduled Ready Queue')).getByLabelText(
        'Unscheduled draft Resumable Chunked Upload Guide 2026',
      ),
    ).toBeInTheDocument();
  });
});
