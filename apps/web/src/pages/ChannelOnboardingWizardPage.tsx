import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  SubscriptionTier,
  WORKSPACE_TIER_CHANNEL_LIMITS,
  YOUTUBE_OAUTH_SCOPES,
  type DashboardChannelCard,
} from '@yt-studio/shared';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  KeyRound,
  LayoutDashboard,
  RefreshCw,
  ShieldCheck,
  Sliders,
  Sparkles,
  Workflow,
  Youtube,
} from 'lucide-react';
import { TopNav } from '../components/layout/TopNav';
import { useChannelStore } from '../stores/channel.store';

export interface OAuthConnectResult {
  channelId: string;
  youtubeChannelId: string;
  title: string;
  subscriberCount?: number;
  viewCount?: number;
  videoCount?: number;
  authUrl?: string;
}

export interface ChannelSettingsInput {
  channelId: string;
  defaultLanguage: string;
  allocatedDailyUnits: number;
  setAsDefault: boolean;
}

export interface InitialSyncResult {
  syncedVideosCount: number;
  uploadsPlaylistId?: string;
  syncStatus: string;
}

export interface ChannelOnboardingWizardPageProps {
  workspaceTier?: SubscriptionTier;
  onInitiateOAuth?: (redirectUri: string) => Promise<OAuthConnectResult>;
  onSaveSettings?: (settings: ChannelSettingsInput) => Promise<void>;
  onSyncChannel?: (params: {
    channelId: string;
    includeUploads: boolean;
    maxPages: number;
  }) => Promise<InitialSyncResult>;
}

const STEPS = [
  { id: 1, title: 'Authorize OAuth', icon: KeyRound },
  { id: 2, title: 'Quota & Defaults', icon: Sliders },
  { id: 3, title: 'Initial Sync', icon: RefreshCw },
  { id: 4, title: 'Ready for Production', icon: CheckCircle2 },
] as const;

export const ChannelOnboardingWizardPage: React.FC<
  ChannelOnboardingWizardPageProps
> = ({
  workspaceTier = SubscriptionTier.PRO,
  onInitiateOAuth,
  onSaveSettings,
  onSyncChannel,
}) => {
  const { channels, addConnectedChannel } = useChannelStore();
  const [step, setStep] = useState<number>(1);
  const [redirectUri, setRedirectUri] = useState(
    'http://localhost:4000/api/v1/youtube/oauth2/callback',
  );
  const [channelTitleDraft, setChannelTitleDraft] = useState('Creator Lab Sandbox');
  const [isWorking, setIsWorking] = useState(false);

  const [connectedChannel, setConnectedChannel] = useState<OAuthConnectResult | null>(
    null,
  );
  const [defaultLanguage, setDefaultLanguage] = useState('en');
  const [allocatedDailyUnits, setAllocatedDailyUnits] = useState(5000);
  const [setAsDefault, setSetAsDefault] = useState(false);

  const [includeUploads, setIncludeUploads] = useState(true);
  const [maxPages, setMaxPages] = useState(5);
  const [syncResult, setSyncResult] = useState<InitialSyncResult | null>(null);

  const tierLimit = WORKSPACE_TIER_CHANNEL_LIMITS[workspaceTier] ?? 1;
  const remainingSlots = Math.max(0, tierLimit - channels.length);

  const handleStep1Authorize = async () => {
    setIsWorking(true);
    try {
      const oauthResult: OAuthConnectResult = onInitiateOAuth
        ? await onInitiateOAuth(redirectUri)
        : {
            channelId: `ch-onboard-${channels.length + 1}`,
            youtubeChannelId: `UConboardChan000000000${channels.length + 1}`.slice(
              0,
              24,
            ),
            title: channelTitleDraft.trim() || 'Connected Studio Channel',
            subscriberCount: 18500,
            viewCount: 640000,
            videoCount: 42,
          };
      setConnectedChannel(oauthResult);
      setStep(2);
    } finally {
      setIsWorking(false);
    }
  };

  const handleStep2Save = async () => {
    if (!connectedChannel) return;
    setIsWorking(true);
    try {
      if (onSaveSettings) {
        await onSaveSettings({
          channelId: connectedChannel.channelId,
          defaultLanguage,
          allocatedDailyUnits,
          setAsDefault,
        });
      }
      setStep(3);
    } finally {
      setIsWorking(false);
    }
  };

  const handleStep3Sync = async () => {
    if (!connectedChannel) return;
    setIsWorking(true);
    try {
      const result: InitialSyncResult = onSyncChannel
        ? await onSyncChannel({
            channelId: connectedChannel.channelId,
            includeUploads,
            maxPages,
          })
        : {
            syncedVideosCount: connectedChannel.videoCount ?? 42,
            uploadsPlaylistId: `UU${connectedChannel.youtubeChannelId.slice(2)}`,
            syncStatus: 'IDLE',
          };
      setSyncResult(result);

      const card: DashboardChannelCard = {
        id: connectedChannel.channelId,
        youtubeChannelId: connectedChannel.youtubeChannelId,
        title: connectedChannel.title,
        subscriberCount: connectedChannel.subscriberCount ?? 0,
        viewCount: connectedChannel.viewCount ?? 0,
        videoCount: result.syncedVideosCount ?? connectedChannel.videoCount ?? 0,
        syncStatus: result.syncStatus,
        isDefault: setAsDefault,
        isActive: true,
      };
      addConnectedChannel(card, { select: true, setAsDefault });
      setStep(4);
    } finally {
      setIsWorking(false);
    }
  };

  return (
    <div className="min-h-screen bg-studio-base text-studio-text-primary antialiased">
      <TopNav />

      <main id="main-content" tabIndex={-1} className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center space-x-2 text-xs font-mono uppercase tracking-wider text-studio-accent-cyan">
              <Youtube className="w-4 h-4 text-studio-accent-red" />
              <span>YouTube Channel Onboarding</span>
              <span className="px-2 py-0.5 rounded bg-studio-surface-2 border border-studio-border-subtle text-studio-text-secondary">
                {remainingSlots} / {tierLimit} slots available ({workspaceTier})
              </span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">
              Connect &amp; Configure YouTube Channel
            </h1>
            <p className="text-sm text-studio-text-secondary">
              Authorize encrypted Google OAuth credentials, allocate daily YouTube quota budget, and hydrate initial upload history.
            </p>
          </div>

          <Link
            to="/dashboard"
            className="inline-flex items-center space-x-1.5 px-3 py-2 rounded-lg bg-studio-surface-2 hover:bg-studio-surface-1 border border-studio-border-medium text-xs font-medium text-studio-text-secondary hover:text-studio-text-primary transition-colors self-start"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Dashboard</span>
          </Link>
        </div>

        {/* Stepper */}
        <nav aria-label="Onboarding Steps" className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {STEPS.map(({ id, title, icon: Icon }) => {
            const active = step === id;
            const completed = step > id;
            return (
              <div
                key={id}
                className={`p-3 rounded-xl border flex items-center space-x-2.5 text-xs transition-colors ${
                  active
                    ? 'bg-studio-accent-red/10 border-studio-border-accent text-studio-text-primary font-semibold'
                    : completed
                      ? 'bg-studio-accent-emerald/10 border-studio-accent-emerald/30 text-studio-accent-emerald'
                      : 'bg-studio-surface-1 border-studio-border-subtle text-studio-text-muted'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>
                  {id}. {title}
                </span>
              </div>
            );
          })}
        </nav>

        {/* Step Content Panel */}
        <section
          className="glass-panel-elevated rounded-2xl p-6 space-y-6"
          aria-label="Onboarding Wizard Step Content"
        >
          {step === 1 && (
            <div className="space-y-5">
              <div className="flex items-start space-x-3">
                <ShieldCheck className="w-5 h-5 text-studio-accent-emerald shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <h2 className="text-base font-semibold">
                    Step 1: Google OAuth 2.0 Consent &amp; Scope Verification
                  </h2>
                  <p className="text-xs text-studio-text-secondary">
                    Refresh and access tokens are encrypted immediately with AES-256-GCM before storage and never exposed in API payloads.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label
                    htmlFor="channel-title-draft"
                    className="block text-xs font-medium text-studio-text-secondary"
                  >
                    Channel Label Preview
                  </label>
                  <input
                    id="channel-title-draft"
                    type="text"
                    value={channelTitleDraft}
                    onChange={(e) => setChannelTitleDraft(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary focus:outline-none focus:border-studio-accent-cyan"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="oauth-redirect-uri"
                    className="block text-xs font-medium text-studio-text-secondary"
                  >
                    OAuth Callback Redirect URI
                  </label>
                  <input
                    id="oauth-redirect-uri"
                    type="url"
                    value={redirectUri}
                    onChange={(e) => setRedirectUri(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm font-mono text-studio-text-primary focus:outline-none focus:border-studio-accent-cyan"
                  />
                </div>
              </div>

              <div className="p-4 rounded-xl bg-studio-surface-2/70 border border-studio-border-subtle space-y-2">
                <div className="text-xs font-semibold text-studio-text-secondary uppercase tracking-wider">
                  Requested Google OAuth Scopes
                </div>
                <ul className="space-y-1 text-xs font-mono text-studio-accent-cyan">
                  {YOUTUBE_OAUTH_SCOPES.map((scope) => (
                    <li key={scope}>• {scope}</li>
                  ))}
                </ul>
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => void handleStep1Authorize()}
                  disabled={isWorking}
                  className="inline-flex items-center space-x-2 px-5 py-2.5 rounded-lg bg-studio-accent-red hover:bg-studio-accent-red-hover text-white text-sm font-semibold shadow-glow-red transition-colors disabled:opacity-60"
                >
                  <span>
                    {isWorking ? 'Authorizing OAuth...' : 'Authorize YouTube Channel'}
                  </span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {step === 2 && connectedChannel && (
            <div className="space-y-5">
              <div className="space-y-1">
                <div className="text-xs font-mono text-studio-accent-emerald">
                  OAuth Verified · {connectedChannel.youtubeChannelId}
                </div>
                <h2 className="text-base font-semibold">
                  Step 2: Configure Quota Budget &amp; Default Preferences for{' '}
                  {connectedChannel.title}
                </h2>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label
                    htmlFor="default-language"
                    className="block text-xs font-medium text-studio-text-secondary"
                  >
                    Default Upload Language
                  </label>
                  <select
                    id="default-language"
                    value={defaultLanguage}
                    onChange={(e) => setDefaultLanguage(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary"
                  >
                    <option value="en">English (en)</option>
                    <option value="es">Spanish (es)</option>
                    <option value="de">German (de)</option>
                    <option value="ja">Japanese (ja)</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="daily-quota-allocation"
                    className="block text-xs font-medium text-studio-text-secondary"
                  >
                    Allocated Daily API Units (PST)
                  </label>
                  <input
                    id="daily-quota-allocation"
                    type="number"
                    min={100}
                    max={10000}
                    step={100}
                    value={allocatedDailyUnits}
                    onChange={(e) => setAllocatedDailyUnits(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm font-mono text-studio-text-primary"
                  />
                </div>
              </div>

              <label className="flex items-center space-x-2.5 text-sm text-studio-text-primary cursor-pointer">
                <input
                  type="checkbox"
                  checked={setAsDefault}
                  onChange={(e) => setSetAsDefault(e.target.checked)}
                  className="rounded border-studio-border-medium bg-studio-surface-2"
                />
                <span>Set as workspace default YouTube channel</span>
              </label>

              <div className="flex justify-between pt-2">
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="px-4 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-xs font-medium text-studio-text-secondary hover:text-studio-text-primary"
                >
                  Back
                </button>
                <button
                  type="button"
                  onClick={() => void handleStep2Save()}
                  disabled={isWorking}
                  className="inline-flex items-center space-x-2 px-5 py-2 rounded-lg bg-studio-accent-cyan text-studio-base text-sm font-semibold hover:opacity-90 disabled:opacity-60"
                >
                  <span>{isWorking ? 'Saving Preferences...' : 'Save & Continue'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {step === 3 && connectedChannel && (
            <div className="space-y-5">
              <div className="space-y-1">
                <h2 className="text-base font-semibold">
                  Step 3: Initial Channel Metadata &amp; Uploads Playlist Sync
                </h2>
                <p className="text-xs text-studio-text-secondary">
                  Uses quota-efficient playlist pagination (1 unit per 50 uploads) to populate your local video cache.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <label className="p-3.5 rounded-xl bg-studio-surface-2 border border-studio-border-subtle flex items-center space-x-2.5 text-sm cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeUploads}
                    onChange={(e) => setIncludeUploads(e.target.checked)}
                  />
                  <span>Include uploads playlist hydration</span>
                </label>

                <div className="space-y-1.5">
                  <label
                    htmlFor="sync-max-pages"
                    className="block text-xs font-medium text-studio-text-secondary"
                  >
                    Max Playlist Pages (50 items/page)
                  </label>
                  <input
                    id="sync-max-pages"
                    type="number"
                    min={1}
                    max={20}
                    value={maxPages}
                    onChange={(e) => setMaxPages(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm font-mono text-studio-text-primary"
                  />
                </div>
              </div>

              <div className="flex justify-between pt-2">
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="px-4 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-xs font-medium text-studio-text-secondary hover:text-studio-text-primary"
                >
                  Back
                </button>
                <button
                  type="button"
                  onClick={() => void handleStep3Sync()}
                  disabled={isWorking}
                  className="inline-flex items-center space-x-2 px-5 py-2 rounded-lg bg-studio-accent-emerald text-studio-base text-sm font-semibold hover:opacity-90 disabled:opacity-60"
                >
                  <RefreshCw className={`w-4 h-4 ${isWorking ? 'animate-spin' : ''}`} />
                  <span>{isWorking ? 'Syncing Channel...' : 'Run Initial Channel Sync'}</span>
                </button>
              </div>
            </div>
          )}

          {step === 4 && connectedChannel && (
            <div className="space-y-5">
              <div className="flex items-start space-x-3">
                <Sparkles className="w-6 h-6 text-studio-accent-emerald shrink-0" />
                <div className="space-y-1">
                  <h2 className="text-lg font-bold text-studio-text-primary">
                    Channel Connected &amp; Selected Globally
                  </h2>
                  <p className="text-sm text-studio-text-secondary">
                    <span className="font-semibold text-studio-text-primary">
                      {connectedChannel.title}
                    </span>{' '}
                    is now active in the Global Channel Switcher with{' '}
                    <span className="font-mono text-studio-accent-emerald">
                      {allocatedDailyUnits.toLocaleString('en-US')}
                    </span>{' '}
                    daily quota units allocated
                    {syncResult ? ` and ${syncResult.syncedVideosCount} synced video(s)` : ''}.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap gap-3 pt-2">
                <Link
                  to="/dashboard"
                  className="inline-flex items-center space-x-2 px-4 py-2 rounded-lg bg-studio-accent-red hover:bg-studio-accent-red-hover text-white text-sm font-semibold shadow-glow-red"
                >
                  <LayoutDashboard className="w-4 h-4" />
                  <span>Open Dashboard Overview</span>
                </Link>
                <Link
                  to="/automation/runs"
                  className="inline-flex items-center space-x-2 px-4 py-2 rounded-lg bg-studio-surface-2 hover:bg-studio-surface-1 border border-studio-border-medium text-sm font-medium text-studio-text-primary"
                >
                  <Workflow className="w-4 h-4 text-studio-accent-cyan" />
                  <span>Configure Automation Runs</span>
                </Link>
              </div>
            </div>
          )}
        </section>
      </main>
    </div>
  );
};
