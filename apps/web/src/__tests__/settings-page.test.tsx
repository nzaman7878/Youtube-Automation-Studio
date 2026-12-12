import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { PrivacyStatus } from '@yt-studio/shared';
import { AppRoutes } from '../App';
import {
  DEFAULT_DEMO_API_KEYS,
  DEFAULT_DEMO_PREFERENCES,
  DEFAULT_DEMO_PROVIDER_SECRETS,
  DEFAULT_DEMO_SETTINGS_WORKSPACE,
  SettingsPage,
} from '../pages/SettingsPage';
import { useChannelStore } from '../stores/channel.store';

describe('Phase 89: Settings, API Keys & Preferences UI (/settings)', () => {
  beforeEach(() => {
    useChannelStore.getState().resetChannels();
  });

  it('navigates via TopNav Settings button to /settings and enforces quota reservation guardrail', async () => {
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={['/']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole('link', { name: 'Workspace Settings' }));

    expect(
      screen.getByRole('heading', {
        level: 1,
        name: /Settings, API Keys & Preferences/i,
      }),
    ).toBeInTheDocument();

    const reservedInput = screen.getByLabelText('Reserved upload quota');
    await user.clear(reservedInput);
    await user.type(reservedInput, '25000');
    await user.click(
      screen.getByRole('button', { name: /Save Settings & Preferences/i }),
    );

    expect(screen.getByRole('alert')).toHaveTextContent(
      /Reserved upload quota cannot exceed daily quota limit/i,
    );
  });

  it('saves preferences, creates & reveals one-time API key, revokes key, and manages masked provider secrets', async () => {
    const user = userEvent.setup();
    const onSaveSettings = vi.fn(async () => undefined);
    const onCreateApiKey = vi.fn(async () => ({
      id: 'key-created-89',
      keyPrefix: 'ytk_live_test89...',
      plaintextKeyOnce: 'ytk_live_test89_secret_token_once',
    }));
    const onRevokeApiKey = vi.fn(async () => undefined);
    const onUpsertProviderSecret = vi.fn(async () => ({
      provider: 'ANTHROPIC' as const,
      label: 'Claude Studio',
      maskedHint: '••••4321',
      updatedAt: '2026-12-12T12:00:00.000Z',
    }));
    const onRemoveProviderSecret = vi.fn(async () => undefined);

    render(
      <MemoryRouter initialEntries={['/settings']}>
        <SettingsPage
          initialWorkspace={DEFAULT_DEMO_SETTINGS_WORKSPACE}
          initialPreferences={DEFAULT_DEMO_PREFERENCES}
          initialApiKeys={DEFAULT_DEMO_API_KEYS}
          initialProviderSecrets={DEFAULT_DEMO_PROVIDER_SECRETS}
          onSaveSettings={onSaveSettings}
          onCreateApiKey={onCreateApiKey}
          onRevokeApiKey={onRevokeApiKey}
          onUpsertProviderSecret={onUpsertProviderSecret}
          onRemoveProviderSecret={onRemoveProviderSecret}
        />
      </MemoryRouter>,
    );

    await user.selectOptions(
      screen.getByLabelText('Default privacy status'),
      PrivacyStatus.UNLISTED,
    );
    await user.click(
      screen.getByRole('button', { name: /Save Settings & Preferences/i }),
    );
    expect(onSaveSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceName: 'Creator Lab Studio',
        preferences: expect.objectContaining({
          defaultPrivacyStatus: PrivacyStatus.UNLISTED,
        }),
      }),
    );

    await user.type(screen.getByLabelText('New API key name'), 'CLI Pipeline');
    await user.click(screen.getByRole('button', { name: /Create API Key/i }));
    expect(onCreateApiKey).toHaveBeenCalledWith({
      name: 'CLI Pipeline',
      scopes: ['videos:read'],
    });
    expect(screen.getByLabelText('New API key secret')).toHaveTextContent(
      'ytk_live_test89_secret_token_once',
    );

    const newKeyRow = screen.getByLabelText('API key CLI Pipeline');
    await user.click(within(newKeyRow).getByRole('button', { name: /Revoke/i }));
    expect(onRevokeApiKey).toHaveBeenCalledWith('key-created-89');
    expect(newKeyRow).toHaveTextContent('Revoked');

    await user.type(
      screen.getByLabelText('Provider secret label'),
      'Claude Studio',
    );
    await user.type(
      screen.getByLabelText('Provider secret value'),
      'sk-ant-prod-key-4321',
    );
    await user.click(
      screen.getByRole('button', { name: /Save Provider Secret/i }),
    );
    expect(onUpsertProviderSecret).toHaveBeenCalledWith({
      provider: 'ANTHROPIC',
      label: 'Claude Studio',
      secretValue: 'sk-ant-prod-key-4321',
    });
    expect(screen.getByLabelText('Provider secret ANTHROPIC')).toHaveTextContent(
      '••••4321',
    );

    await user.click(
      screen.getByRole('button', { name: 'Remove ANTHROPIC secret' }),
    );
    expect(onRemoveProviderSecret).toHaveBeenCalledWith('ANTHROPIC');
  });
});
