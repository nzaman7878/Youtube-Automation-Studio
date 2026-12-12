import React, { useState } from 'react';
import {
  ExternalProviderKeyEnum,
  PrivacyStatus,
  WorkspaceKeyScopeEnum,
  type CreateApiKeyInput,
  type ExternalProviderKey,
  type UpdateWorkspaceSettingsInput,
  type UpsertProviderSecretInput,
  type WorkspaceKeyScope,
  type WorkspacePreferences,
  type WorkspaceQuotaConfig,
} from '@yt-studio/shared';
import {
  KeyRound,
  Plus,
  Settings,
  Shield,
  Sliders,
  Trash2,
} from 'lucide-react';
import { TopNav } from '../components/layout/TopNav';
import { useThemeStore } from '../stores/theme.store';

export interface WorkspaceApiKeyView {
  id: string;
  name: string;
  keyPrefix: string;
  scopes: WorkspaceKeyScope[];
  createdAt: string;
  revokedAt?: string;
}

export interface ProviderSecretView {
  provider: ExternalProviderKey;
  label: string;
  maskedHint: string;
  updatedAt: string;
}

export const DEFAULT_DEMO_SETTINGS_WORKSPACE = {
  id: 'ws-demo-1',
  name: 'Creator Lab Studio',
  slug: 'creator-lab-studio',
  tier: 'PRO',
  quotaConfig: {
    dailyQuotaLimit: 10000,
    reservedUploadQuota: 6000,
    circuitBreakerPercent: 85,
  } satisfies WorkspaceQuotaConfig,
};

export const DEFAULT_DEMO_PREFERENCES: WorkspacePreferences = {
  defaultLanguage: 'en',
  timezone: 'America/Los_Angeles',
  defaultPrivacyStatus: PrivacyStatus.PRIVATE,
  defaultUploadChunkMb: 8,
  autoGenerateCaptions: true,
  requireHitlApprovalForPublish: true,
  themePreference: 'dark',
};

export const DEFAULT_DEMO_API_KEYS: readonly WorkspaceApiKeyView[] = [
  {
    id: 'key-1',
    name: 'n8n Production Automation',
    keyPrefix: 'ytk_live_a4f9e...',
    scopes: ['videos:read', 'webhooks:trigger'],
    createdAt: '2026-12-01T10:00:00.000Z',
  },
];

export const DEFAULT_DEMO_PROVIDER_SECRETS: readonly ProviderSecretView[] = [
  {
    provider: 'OPENAI',
    label: 'Primary LLM Production Key',
    maskedHint: '••••84ab',
    updatedAt: '2026-12-05T14:20:00.000Z',
  },
];

export interface SettingsPageProps {
  initialWorkspace?: typeof DEFAULT_DEMO_SETTINGS_WORKSPACE;
  initialPreferences?: WorkspacePreferences;
  initialApiKeys?: readonly WorkspaceApiKeyView[];
  initialProviderSecrets?: readonly ProviderSecretView[];
  onSaveSettings?: (
    input: UpdateWorkspaceSettingsInput,
  ) => Promise<void> | void;
  onCreateApiKey?: (
    input: CreateApiKeyInput,
  ) => Promise<{ id: string; keyPrefix: string; plaintextKeyOnce: string } | void>;
  onRevokeApiKey?: (keyId: string) => Promise<void> | void;
  onUpsertProviderSecret?: (
    input: UpsertProviderSecretInput,
  ) => Promise<ProviderSecretView | void>;
  onRemoveProviderSecret?: (provider: ExternalProviderKey) => Promise<void> | void;
}

export const SettingsPage: React.FC<SettingsPageProps> = ({
  initialWorkspace = DEFAULT_DEMO_SETTINGS_WORKSPACE,
  initialPreferences = DEFAULT_DEMO_PREFERENCES,
  initialApiKeys = DEFAULT_DEMO_API_KEYS,
  initialProviderSecrets = DEFAULT_DEMO_PROVIDER_SECRETS,
  onSaveSettings,
  onCreateApiKey,
  onRevokeApiKey,
  onUpsertProviderSecret,
  onRemoveProviderSecret,
}) => {
  const { theme, setTheme } = useThemeStore();

  const [workspaceName, setWorkspaceName] = useState(initialWorkspace.name);
  const [dailyQuotaLimit, setDailyQuotaLimit] = useState(
    String(initialWorkspace.quotaConfig.dailyQuotaLimit),
  );
  const [reservedUploadQuota, setReservedUploadQuota] = useState(
    String(initialWorkspace.quotaConfig.reservedUploadQuota),
  );
  const [circuitBreakerPercent, setCircuitBreakerPercent] = useState(
    String(initialWorkspace.quotaConfig.circuitBreakerPercent),
  );

  const [defaultLanguage, setDefaultLanguage] = useState(
    initialPreferences.defaultLanguage,
  );
  const [timezone, setTimezone] = useState(initialPreferences.timezone);
  const [defaultPrivacy, setDefaultPrivacy] = useState<PrivacyStatus>(
    initialPreferences.defaultPrivacyStatus,
  );
  const [autoGenerateCaptions, setAutoGenerateCaptions] = useState(
    initialPreferences.autoGenerateCaptions,
  );
  const [requireHitlApproval, setRequireHitlApproval] = useState(
    initialPreferences.requireHitlApprovalForPublish,
  );

  const [apiKeys, setApiKeys] = useState<WorkspaceApiKeyView[]>([...initialApiKeys]);
  const [newKeyName, setNewKeyName] = useState('');
  const [newKeyScopes, setNewKeyScopes] = useState<WorkspaceKeyScope[]>([
    'videos:read',
  ]);
  const [revealedTokenOnce, setRevealedTokenOnce] = useState<string | null>(null);

  const [providerSecrets, setProviderSecrets] = useState<ProviderSecretView[]>([
    ...initialProviderSecrets,
  ]);
  const [providerType, setProviderType] = useState<ExternalProviderKey>('ANTHROPIC');
  const [providerLabel, setProviderLabel] = useState('');
  const [providerSecretInput, setProviderSecretInput] = useState('');

  const [isBusy, setIsBusy] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const toggleScope = (scope: WorkspaceKeyScope) => {
    setNewKeyScopes((prev) =>
      prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope],
    );
  };

  const handleSaveGeneral = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorBanner(null);
    setStatusMessage(null);

    const daily = Number.parseInt(dailyQuotaLimit, 10);
    const reserved = Number.parseInt(reservedUploadQuota, 10);
    const breaker = Number.parseInt(circuitBreakerPercent, 10);

    if (!workspaceName.trim() || workspaceName.trim().length < 2) {
      setErrorBanner('Workspace name must be at least 2 characters.');
      return;
    }
    if (!Number.isFinite(daily) || daily <= 0) {
      setErrorBanner('Daily quota limit must be positive.');
      return;
    }
    if (!Number.isFinite(reserved) || reserved < 0 || reserved > daily) {
      setErrorBanner('Reserved upload quota cannot exceed daily quota limit.');
      return;
    }

    const payload: UpdateWorkspaceSettingsInput = {
      workspaceName: workspaceName.trim(),
      quotaConfig: {
        dailyQuotaLimit: daily,
        reservedUploadQuota: reserved,
        circuitBreakerPercent: Math.min(95, Math.max(50, breaker || 85)),
      },
      preferences: {
        defaultLanguage: defaultLanguage.trim() || 'en',
        timezone: timezone.trim() || 'America/Los_Angeles',
        defaultPrivacyStatus: defaultPrivacy,
        autoGenerateCaptions,
        requireHitlApprovalForPublish: requireHitlApproval,
        themePreference: theme,
      },
    };

    setIsBusy(true);
    try {
      await onSaveSettings?.(payload);
      setStatusMessage('Saved workspace settings, quota guardrails, and preferences.');
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Failed to save workspace settings',
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handleCreateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorBanner(null);
    setStatusMessage(null);

    if (!newKeyName.trim() || newKeyName.trim().length < 2) {
      setErrorBanner('API key name must be at least 2 characters.');
      return;
    }
    if (newKeyScopes.length === 0) {
      setErrorBanner('Select at least one permission scope for the API key.');
      return;
    }

    setIsBusy(true);
    try {
      const apiRes = await onCreateApiKey?.({
        name: newKeyName.trim(),
        scopes: newKeyScopes,
      });

      const plaintext =
        (apiRes && apiRes.plaintextKeyOnce) ||
        `ytk_live_${Math.random().toString(36).slice(2, 14)}`;
      const createdItem: WorkspaceApiKeyView = {
        id: (apiRes && apiRes.id) || `key-${Date.now()}`,
        name: newKeyName.trim(),
        keyPrefix: (apiRes && apiRes.keyPrefix) || `${plaintext.slice(0, 14)}...`,
        scopes: [...newKeyScopes],
        createdAt: new Date().toISOString(),
      };

      setApiKeys((prev) => [createdItem, ...prev]);
      setRevealedTokenOnce(plaintext);
      setNewKeyName('');
      setStatusMessage(`Created API key "${createdItem.name}". Copy it now — it will not be shown again.`);
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Failed to create API key',
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handleRevokeKey = async (key: WorkspaceApiKeyView) => {
    setErrorBanner(null);
    setStatusMessage(null);
    setIsBusy(true);
    try {
      await onRevokeApiKey?.(key.id);
      setApiKeys((prev) =>
        prev.map((item) =>
          item.id === key.id
            ? { ...item, revokedAt: new Date().toISOString() }
            : item,
        ),
      );
      setStatusMessage(`Revoked API key "${key.name}".`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleUpsertSecret = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorBanner(null);
    setStatusMessage(null);

    if (!providerLabel.trim()) {
      setErrorBanner('Provider label is required.');
      return;
    }
    if (providerSecretInput.trim().length < 8) {
      setErrorBanner('Secret value must be at least 8 characters.');
      return;
    }

    setIsBusy(true);
    try {
      const saved = await onUpsertProviderSecret?.({
        provider: providerType,
        label: providerLabel.trim(),
        secretValue: providerSecretInput.trim(),
      });

      const entry: ProviderSecretView = saved ?? {
        provider: providerType,
        label: providerLabel.trim(),
        maskedHint: `••••${providerSecretInput.trim().slice(-4)}`,
        updatedAt: new Date().toISOString(),
      };

      setProviderSecrets((prev) => [
        entry,
        ...prev.filter((p) => p.provider !== entry.provider),
      ]);
      setProviderLabel('');
      setProviderSecretInput('');
      setStatusMessage(`Encrypted & stored ${entry.provider} secret (${entry.maskedHint}).`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleRemoveSecret = async (provider: ExternalProviderKey) => {
    setErrorBanner(null);
    setStatusMessage(null);
    setIsBusy(true);
    try {
      await onRemoveProviderSecret?.(provider);
      setProviderSecrets((prev) => prev.filter((p) => p.provider !== provider));
      setStatusMessage(`Removed ${provider} secret.`);
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-studio-bg-primary text-studio-text-primary">
      <TopNav />

      <main id="main-content" tabIndex={-1} className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        <div className="space-y-1">
          <div className="inline-flex items-center space-x-2 text-xs font-mono uppercase tracking-wider text-studio-accent-cyan">
            <Settings className="w-4 h-4" />
            <span>Workspace Governance &amp; Security</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">
            Settings, API Keys &amp; Preferences
          </h1>
          <p className="text-sm text-studio-text-secondary">
            Configure YouTube quota circuit-breaker guardrails, studio workflow defaults, scoped workspace API keys, and encrypted third-party provider secrets.
          </p>
        </div>

        {errorBanner && (
          <div
            role="alert"
            className="p-3.5 rounded-xl bg-studio-accent-red/10 border border-studio-border-accent text-xs text-studio-accent-red font-medium"
          >
            {errorBanner}
          </div>
        )}

        {statusMessage && (
          <div
            role="status"
            className="p-3.5 rounded-xl bg-studio-accent-emerald/10 border border-studio-accent-emerald/40 text-xs text-studio-accent-emerald font-medium"
          >
            {statusMessage}
          </div>
        )}

        {revealedTokenOnce && (
          <div
            role="status"
            aria-label="New API key secret"
            className="p-4 rounded-xl bg-studio-accent-amber/10 border border-studio-accent-amber/50 space-y-1"
          >
            <p className="text-xs font-semibold text-studio-accent-amber">
              One-Time API Key Token (copy now — hashed before storage):
            </p>
            <code className="block text-sm font-mono text-studio-text-primary break-all">
              {revealedTokenOnce}
            </code>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* General Settings, Quota & Preferences */}
          <form
            onSubmit={(e) => void handleSaveGeneral(e)}
            aria-label="Workspace Settings and Preferences Form"
            className="lg:col-span-6 glass-panel rounded-xl p-6 space-y-5 border border-studio-border-subtle"
          >
            <h2 className="text-base font-semibold flex items-center space-x-2">
              <Sliders className="w-4 h-4 text-studio-accent-cyan" />
              <span>Workspace Quota &amp; Studio Preferences</span>
            </h2>

            <div className="space-y-1">
              <label className="text-xs font-medium text-studio-text-secondary block">
                Workspace Name
              </label>
              <input
                type="text"
                aria-label="Workspace name"
                value={workspaceName}
                onChange={(e) => setWorkspaceName(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-medium text-studio-text-secondary block">
                  Daily Quota Limit
                </label>
                <input
                  type="number"
                  aria-label="Daily quota limit"
                  value={dailyQuotaLimit}
                  onChange={(e) => setDailyQuotaLimit(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm font-mono text-studio-text-primary"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-studio-text-secondary block">
                  Reserved Upload Buffer
                </label>
                <input
                  type="number"
                  aria-label="Reserved upload quota"
                  value={reservedUploadQuota}
                  onChange={(e) => setReservedUploadQuota(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm font-mono text-studio-text-primary"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-studio-text-secondary block">
                  Circuit Breaker %
                </label>
                <input
                  type="number"
                  aria-label="Circuit breaker percent"
                  value={circuitBreakerPercent}
                  onChange={(e) => setCircuitBreakerPercent(e.target.value)}
                  min={50}
                  max={95}
                  className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm font-mono text-studio-text-primary"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-medium text-studio-text-secondary block">
                  Default Privacy
                </label>
                <select
                  aria-label="Default privacy status"
                  value={defaultPrivacy}
                  onChange={(e) => setDefaultPrivacy(e.target.value as PrivacyStatus)}
                  className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-xs text-studio-text-primary"
                >
                  <option value={PrivacyStatus.PRIVATE}>Private</option>
                  <option value={PrivacyStatus.UNLISTED}>Unlisted</option>
                  <option value={PrivacyStatus.PUBLIC}>Public</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-studio-text-secondary block">
                  Default Language
                </label>
                <input
                  type="text"
                  aria-label="Default language"
                  value={defaultLanguage}
                  onChange={(e) => setDefaultLanguage(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-xs text-studio-text-primary"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-studio-text-secondary block">
                  Studio Theme
                </label>
                <select
                  aria-label="Studio theme"
                  value={theme}
                  onChange={(e) =>
                    setTheme(e.target.value === 'light' ? 'light' : 'dark')
                  }
                  className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-xs text-studio-text-primary"
                >
                  <option value="dark">Dark Mode</option>
                  <option value="light">Light Mode</option>
                </select>
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-studio-text-secondary block">
                Workspace Timezone (IANA)
              </label>
              <input
                type="text"
                aria-label="Workspace timezone"
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-xs font-mono text-studio-text-primary"
              />
            </div>

            <div className="space-y-2 pt-2">
              <label className="flex items-center justify-between text-xs p-2.5 rounded-lg bg-studio-surface-2 border border-studio-border-subtle cursor-pointer">
                <span>Require Human-in-the-Loop Approval Before Publish</span>
                <input
                  type="checkbox"
                  aria-label="Require HITL approval before publish"
                  checked={requireHitlApproval}
                  onChange={(e) => setRequireHitlApproval(e.target.checked)}
                />
              </label>
              <label className="flex items-center justify-between text-xs p-2.5 rounded-lg bg-studio-surface-2 border border-studio-border-subtle cursor-pointer">
                <span>Auto-Generate SRT Captions After Upload</span>
                <input
                  type="checkbox"
                  aria-label="Auto-generate captions"
                  checked={autoGenerateCaptions}
                  onChange={(e) => setAutoGenerateCaptions(e.target.checked)}
                />
              </label>
            </div>

            <button
              type="submit"
              disabled={isBusy}
              className="px-4 py-2 rounded-lg bg-studio-accent-cyan text-studio-bg-primary text-xs font-semibold hover:opacity-90"
            >
              Save Settings &amp; Preferences
            </button>
          </form>

          {/* Right 6 columns: API Keys & Encrypted Provider Secrets */}
          <div className="lg:col-span-6 space-y-6">
            <section
              aria-label="Scoped Workspace API Keys"
              className="glass-panel rounded-xl p-6 space-y-4 border border-studio-border-subtle"
            >
              <h2 className="text-base font-semibold flex items-center space-x-2">
                <KeyRound className="w-4 h-4 text-studio-accent-amber" />
                <span>Workspace API Keys</span>
              </h2>

              <form onSubmit={(e) => void handleCreateKey(e)} className="space-y-3">
                <div className="flex gap-2">
                  <input
                    type="text"
                    aria-label="New API key name"
                    value={newKeyName}
                    onChange={(e) => setNewKeyName(e.target.value)}
                    placeholder="e.g. CI Deploy CLI"
                    className="flex-1 px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary"
                  />
                  <button
                    type="submit"
                    disabled={isBusy}
                    className="inline-flex items-center space-x-1.5 px-3 py-2 rounded-lg bg-studio-accent-red hover:bg-studio-accent-red-hover text-white text-xs font-semibold shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Create API Key</span>
                  </button>
                </div>

                <div className="flex flex-wrap gap-2">
                  {WorkspaceKeyScopeEnum.options.map((scope) => (
                    <label
                      key={scope}
                      className="inline-flex items-center space-x-1.5 px-2.5 py-1 rounded-lg bg-studio-surface-2 border border-studio-border-subtle text-[11px] font-mono cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={newKeyScopes.includes(scope)}
                        onChange={() => toggleScope(scope)}
                      />
                      <span>{scope}</span>
                    </label>
                  ))}
                </div>
              </form>

              <div className="space-y-2 pt-2">
                {apiKeys.map((k) => (
                  <div
                    key={k.id}
                    aria-label={`API key ${k.name}`}
                    className="p-3 rounded-lg bg-studio-surface-2 border border-studio-border-subtle flex items-center justify-between gap-3"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold">{k.name}</span>
                        <span className="text-[10px] font-mono text-studio-text-muted">
                          {k.keyPrefix}
                        </span>
                        {k.revokedAt && (
                          <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-studio-accent-red/15 text-studio-accent-red">
                            Revoked
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] font-mono text-studio-accent-cyan truncate">
                        {k.scopes.join(', ')}
                      </p>
                    </div>

                    {!k.revokedAt && (
                      <button
                        type="button"
                        disabled={isBusy}
                        aria-label={`Revoke ${k.name}`}
                        onClick={() => void handleRevokeKey(k)}
                        className="px-2.5 py-1 rounded-lg bg-studio-surface-1 hover:bg-studio-accent-red/15 border border-studio-border-medium text-[11px] font-semibold text-studio-accent-red shrink-0"
                      >
                        Revoke
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </section>

            <section
              aria-label="Encrypted External Provider Keys"
              className="glass-panel rounded-xl p-6 space-y-4 border border-studio-border-subtle"
            >
              <h2 className="text-base font-semibold flex items-center space-x-2">
                <Shield className="w-4 h-4 text-studio-accent-emerald" />
                <span>Encrypted AI &amp; Email Provider Secrets</span>
              </h2>

              <form onSubmit={(e) => void handleUpsertSecret(e)} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <select
                    aria-label="Provider secret type"
                    value={providerType}
                    onChange={(e) =>
                      setProviderType(e.target.value as ExternalProviderKey)
                    }
                    className="px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-xs text-studio-text-primary"
                  >
                    {ExternalProviderKeyEnum.options.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    aria-label="Provider secret label"
                    value={providerLabel}
                    onChange={(e) => setProviderLabel(e.target.value)}
                    placeholder="Label (e.g. Claude Production)"
                    className="px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-xs text-studio-text-primary"
                  />
                  <input
                    type="password"
                    aria-label="Provider secret value"
                    value={providerSecretInput}
                    onChange={(e) => setProviderSecretInput(e.target.value)}
                    placeholder="sk-..."
                    className="px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-xs font-mono text-studio-text-primary"
                  />
                </div>
                <button
                  type="submit"
                  disabled={isBusy}
                  className="px-3 py-1.5 rounded-lg bg-studio-surface-2 hover:bg-studio-accent-emerald/15 border border-studio-border-medium text-xs font-semibold text-studio-accent-emerald"
                >
                  Save Provider Secret
                </button>
              </form>

              <div className="space-y-2">
                {providerSecrets.map((sec) => (
                  <div
                    key={sec.provider}
                    aria-label={`Provider secret ${sec.provider}`}
                    className="p-3 rounded-lg bg-studio-surface-2 border border-studio-border-subtle flex items-center justify-between gap-2"
                  >
                    <div>
                      <p className="text-xs font-semibold">
                        {sec.provider} · {sec.label}
                      </p>
                      <p className="text-[11px] font-mono text-studio-text-muted">
                        Masked: {sec.maskedHint}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={isBusy}
                      aria-label={`Remove ${sec.provider} secret`}
                      onClick={() => void handleRemoveSecret(sec.provider)}
                      className="p-1.5 rounded-lg bg-studio-surface-1 hover:bg-studio-accent-red/15 text-studio-text-muted hover:text-studio-accent-red border border-studio-border-medium"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </section>
          </div>
        </div>
      </main>
    </div>
  );
};
