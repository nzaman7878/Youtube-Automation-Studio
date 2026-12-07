import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { SubscriptionTier } from '@yt-studio/shared';
import { AppRoutes } from '../App';
import { ChannelOnboardingWizardPage } from '../pages/ChannelOnboardingWizardPage';
import { useChannelStore } from '../stores/channel.store';

describe('Phase 76: Global Channel Switcher & Onboarding Wizard UI', () => {
  beforeEach(() => {
    useChannelStore.getState().resetChannels();
  });

  it('switches active channel globally via TopNav ChannelSwitcher and synchronizes DashboardOverviewPage metrics', async () => {
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    const switcherBtn = screen.getByRole('button', {
      name: /Global Channel Switcher/i,
    });
    expect(switcherBtn).toHaveTextContent('All Channels (2)');
    expect(screen.getByLabelText('Dashboard KPIs')).toHaveTextContent('184,200');

    await user.click(switcherBtn);
    const listbox = screen.getByRole('listbox', { name: /Workspace Channels/i });
    expect(listbox).toHaveTextContent('Creator Lab Main');
    expect(listbox).toHaveTextContent('Creator Lab Shorts');

    const connectLink = screen.getByRole('link', { name: /Connect New Channel/i });
    expect(connectLink).toHaveAttribute('href', '/channels/onboarding');

    await user.click(within(listbox).getByRole('option', { name: /Creator Lab Shorts/i }));
    expect(switcherBtn).toHaveTextContent('Creator Lab Shorts');
    expect(screen.getByLabelText('Dashboard KPIs')).toHaveTextContent('42,200');
  });

  it('completes the 4-step Channel Onboarding Wizard on /channels/onboarding and selects the new channel globally', async () => {
    const user = userEvent.setup();

    const onInitiateOAuth = vi.fn(async () => ({
      channelId: 'ch-new-76',
      youtubeChannelId: 'UConboard76Channel00001',
      title: 'Creator Lab Podcasts',
      subscriberCount: 9500,
      viewCount: 310000,
      videoCount: 19,
    }));
    const onSaveSettings = vi.fn(async () => undefined);
    const onSyncChannel = vi.fn(async () => ({
      syncedVideosCount: 19,
      uploadsPlaylistId: 'UUonboard76Channel00001',
      syncStatus: 'IDLE',
    }));

    render(
      <MemoryRouter initialEntries={['/channels/onboarding']}>
        <ChannelOnboardingWizardPage
          workspaceTier={SubscriptionTier.PRO}
          onInitiateOAuth={onInitiateOAuth}
          onSaveSettings={onSaveSettings}
          onSyncChannel={onSyncChannel}
        />
      </MemoryRouter>,
    );

    expect(
      screen.getByRole('heading', {
        level: 1,
        name: /Connect & Configure YouTube Channel/i,
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/youtube\.force-ssl/i),
    ).toBeInTheDocument();

    // Step 1 -> 2
    await user.click(
      screen.getByRole('button', { name: /Authorize YouTube Channel/i }),
    );
    expect(onInitiateOAuth).toHaveBeenCalledTimes(1);
    expect(
      screen.getByText(/Configure Quota Budget & Default Preferences for Creator Lab Podcasts/i),
    ).toBeInTheDocument();

    // Step 2 -> 3
    await user.selectOptions(screen.getByLabelText(/Default Upload Language/i), 'es');
    const quotaInput = screen.getByLabelText(/Allocated Daily API Units/i);
    await user.clear(quotaInput);
    await user.type(quotaInput, '6500');
    await user.click(screen.getByRole('checkbox', { name: /workspace default/i }));
    await user.click(screen.getByRole('button', { name: /Save & Continue/i }));

    expect(onSaveSettings).toHaveBeenCalledWith({
      channelId: 'ch-new-76',
      defaultLanguage: 'es',
      allocatedDailyUnits: 6500,
      setAsDefault: true,
    });

    // Step 3 -> 4
    await user.click(
      screen.getByRole('button', { name: /Run Initial Channel Sync/i }),
    );
    expect(onSyncChannel).toHaveBeenCalledWith({
      channelId: 'ch-new-76',
      includeUploads: true,
      maxPages: 5,
    });

    expect(
      screen.getByText(/Channel Connected & Selected Globally/i),
    ).toBeInTheDocument();
    expect(useChannelStore.getState().selectedChannelId).toBe('ch-new-76');
    const storedNew = useChannelStore
      .getState()
      .channels.find((c) => c.id === 'ch-new-76');
    expect(storedNew?.isDefault).toBe(true);
    expect(
      screen.getByRole('link', { name: /Open Dashboard Overview/i }),
    ).toHaveAttribute('href', '/dashboard');
  });
});
