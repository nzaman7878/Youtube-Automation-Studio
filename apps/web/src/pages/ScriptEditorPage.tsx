import React, { useMemo, useState } from 'react';
import {
  VideoPipelineStatus,
  estimateScriptMetrics,
  type SaveVideoScriptInput,
  type VideoScriptSectionInput,
} from '@yt-studio/shared';
import {
  Clock,
  FileEdit,
  Film,
  Plus,
  Save,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react';
import { TopNav } from '../components/layout/TopNav';
import { useChannelStore } from '../stores/channel.store';

export interface VideoScriptDraftView {
  videoId: string;
  channelId: string;
  title: string;
  status: VideoPipelineStatus;
  openingHook: string;
  hookVisualDirection?: string;
  sections: VideoScriptSectionInput[];
  closingCta: string;
  ctaType: 'SUBSCRIBE' | 'COMMENT' | 'LEAD_MAGNET' | 'NEXT_VIDEO' | 'PRODUCT' | 'CUSTOM';
  bRollNotes: string[];
  pacingNotes?: string;
}

export const DEFAULT_DEMO_SCRIPT_DRAFTS: readonly VideoScriptDraftView[] = [
  {
    videoId: 'vid-kanban-2',
    channelId: 'ch-demo-1',
    title: 'YouTube Quota Circuit Breaker Architecture',
    status: VideoPipelineStatus.SCRIPTING,
    openingHook:
      'Most YouTube automation apps crash at noon PST when search polling burns their entire 10,000-unit daily budget. Here is the Redis circuit breaker that stopped our uploads from ever failing.',
    hookVisualDirection: 'Terminal overlay showing live PST quota gauge hitting 85%',
    sections: [
      {
        heading: '1. Why Naive Polling Destroys Your Upload Budget',
        timestampStart: '00:25',
        spokenScript:
          'Every search.list query costs 100 units, whereas reading your uploads playlist costs 1 unit per 50 videos. Without isolating critical upload tokens, background sync workers starve scheduled publishing.',
        retentionAnchor: 'Reveal exact unit cost comparison table on screen',
        visualCue: 'Animated quota breakdown diagram',
      },
      {
        heading: '2. Atomic Redis Lua Circuit Breaker & Reserved Buffer',
        timestampStart: '02:10',
        spokenScript:
          'By reserving 6,000 daily units exclusively for resumable uploads and tripping an atomic Redis breaker at 85 percent general spend, every scheduled premiere publishes cleanly even under heavy load.',
        retentionAnchor: 'Walk through real Lua script execution path',
        visualCue: 'Code walkthrough in VS Code',
      },
    ],
    closingCta:
      'Watch our next breakdown on resilient resumable chunked uploads to complete the reliability stack.',
    ctaType: 'NEXT_VIDEO',
    bRollNotes: ['Studio server dashboard metrics', 'Redis CLI atomic script trace'],
    pacingNotes: 'Keep intro hook tight under 18 seconds; pause briefly before architecture diagram.',
  },
  {
    videoId: 'vid-kanban-3',
    channelId: 'ch-demo-2',
    title: '60s n8n HMAC Webhook Signing Tip',
    status: VideoPipelineStatus.SEO_REVIEW,
    openingHook:
      'If your n8n webhooks are exposed without HMAC timestamp verification, anyone can spoof automation triggers.',
    hookVisualDirection: 'Close-up code highlight on x-yt-studio-signature',
    sections: [
      {
        heading: 'Timing-Safe Signature & 5-Minute Replay Window',
        timestampStart: '00:12',
        spokenScript:
          'Compute HMAC-SHA256 over timestamp dot body, check clock skew under 300 seconds, and compare digests using crypto.timingSafeEqual.',
        visualCue: 'Sequence diagram flash',
      },
    ],
    closingCta: 'Subscribe for weekly 60-second production security tips.',
    ctaType: 'SUBSCRIBE',
    bRollNotes: ['Postman request rejected with 401'],
  },
];

export interface ScriptEditorPageProps {
  initialDrafts?: readonly VideoScriptDraftView[];
  onGenerateAiScript?: (input: {
    videoId: string;
    channelId: string;
    title: string;
    outline: string;
    targetMinutes: number;
  }) => Promise<Partial<VideoScriptDraftView> | void>;
  onAiAssist?: (input: {
    mode: 'REWRITE_HOOK' | 'TIGHTEN_SECTION' | 'GENERATE_CTA';
    videoId: string;
    text: string;
    sectionIndex?: number;
  }) => Promise<string | void>;
  onSaveScript?: (videoId: string, payload: SaveVideoScriptInput) => Promise<void>;
}

function formatDurationLabel(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}m ${String(secs).padStart(2, '0')}s`;
}

export const ScriptEditorPage: React.FC<ScriptEditorPageProps> = ({
  initialDrafts = DEFAULT_DEMO_SCRIPT_DRAFTS,
  onGenerateAiScript,
  onAiAssist,
  onSaveScript,
}) => {
  const { selectedChannelId } = useChannelStore();
  const [drafts, setDrafts] = useState<readonly VideoScriptDraftView[]>(initialDrafts);

  const visibleDrafts = useMemo(() => {
    if (selectedChannelId === 'ALL') return drafts;
    return drafts.filter((d) => d.channelId === selectedChannelId);
  }, [drafts, selectedChannelId]);

  const [activeVideoId, setActiveVideoId] = useState<string>(
    initialDrafts[0]?.videoId ?? '',
  );

  const activeDraft =
    visibleDrafts.find((d) => d.videoId === activeVideoId) ?? visibleDrafts[0] ?? null;

  const [aiOutline, setAiOutline] = useState('');
  const [targetMinutes, setTargetMinutes] = useState<number>(8);
  const [newBRollCue, setNewBRollCue] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);

  const metrics = useMemo(() => {
    if (!activeDraft) return { wordCount: 0, estimatedDurationSeconds: 0 };
    return estimateScriptMetrics({
      openingHook: activeDraft.openingHook,
      sections: activeDraft.sections,
      closingCta: activeDraft.closingCta,
    });
  }, [activeDraft]);

  const updateActiveDraft = (
    updater: (prev: VideoScriptDraftView) => VideoScriptDraftView,
  ) => {
    if (!activeDraft) return;
    setSaveMessage(null);
    setDrafts((prev) =>
      prev.map((d) => (d.videoId === activeDraft.videoId ? updater(d) : d)),
    );
  };

  const handleGenerateFullScript = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDraft) return;
    setIsGenerating(true);
    try {
      const outlineText = aiOutline.trim() || `Structured deep dive for ${activeDraft.title}`;
      const result = onGenerateAiScript
        ? await onGenerateAiScript({
            videoId: activeDraft.videoId,
            channelId: activeDraft.channelId,
            title: activeDraft.title,
            outline: outlineText,
            targetMinutes,
          })
        : undefined;

      updateActiveDraft((prev) => ({
        ...prev,
        openingHook:
          result?.openingHook ??
          `Stop guessing why ${prev.title} breaks under load—here is the tested architecture for ${targetMinutes}-minute production clarity.`,
        sections:
          result?.sections && result.sections.length > 0
            ? result.sections
            : [
                ...prev.sections,
                {
                  heading: `AI Expansion: ${outlineText.slice(0, 48)}`,
                  timestampStart: '04:00',
                  spokenScript:
                    'Walk viewers step-by-step through the benchmark trade-offs, failure modes, and clean rollback safeguards.',
                  visualCue: 'Split terminal benchmark comparison',
                },
              ],
        closingCta: result?.closingCta ?? prev.closingCta,
        bRollNotes: result?.bRollNotes ?? prev.bRollNotes,
      }));
    } finally {
      setIsGenerating(false);
    }
  };

  const handleRewriteHook = async () => {
    if (!activeDraft) return;
    setIsGenerating(true);
    try {
      const rewritten = onAiAssist
        ? await onAiAssist({
            mode: 'REWRITE_HOOK',
            videoId: activeDraft.videoId,
            text: activeDraft.openingHook,
          })
        : undefined;

      updateActiveDraft((prev) => ({
        ...prev,
        openingHook:
          rewritten ||
          `One unnoticed quota leak can silently stall every scheduled upload—unless you wire this safeguard first.`,
      }));
    } finally {
      setIsGenerating(false);
    }
  };

  const handleTightenSection = async (index: number) => {
    if (!activeDraft) return;
    const section = activeDraft.sections[index];
    if (!section) return;
    setIsGenerating(true);
    try {
      const tightened = onAiAssist
        ? await onAiAssist({
            mode: 'TIGHTEN_SECTION',
            videoId: activeDraft.videoId,
            text: section.spokenScript,
            sectionIndex: index,
          })
        : undefined;

      updateActiveDraft((prev) => ({
        ...prev,
        sections: prev.sections.map((s, idx) =>
          idx === index
            ? {
                ...s,
                spokenScript:
                  tightened || `${s.spokenScript.trim()} [Trimmed for higher pacing & clarity.]`,
              }
            : s,
        ),
      }));
    } finally {
      setIsGenerating(false);
    }
  };

  const handleAddSection = () => {
    updateActiveDraft((prev) => ({
      ...prev,
      sections: [
        ...prev.sections,
        {
          heading: `Section ${prev.sections.length + 1}: New Key Point`,
          timestampStart: '00:00',
          spokenScript: 'Enter the spoken narration and key viewer takeaway for this chapter.',
          visualCue: 'Screen recording or diagram',
        },
      ],
    }));
  };

  const handleRemoveSection = (index: number) => {
    if (!activeDraft || activeDraft.sections.length <= 1) return;
    updateActiveDraft((prev) => ({
      ...prev,
      sections: prev.sections.filter((_, idx) => idx !== index),
    }));
  };

  const handleAddBRoll = () => {
    const clean = newBRollCue.trim();
    if (!clean) return;
    updateActiveDraft((prev) => ({
      ...prev,
      bRollNotes: [...prev.bRollNotes, clean],
    }));
    setNewBRollCue('');
  };

  const handleSave = async () => {
    if (!activeDraft) return;
    setIsSaving(true);
    try {
      const payload: SaveVideoScriptInput = {
        openingHook: activeDraft.openingHook,
        hookVisualDirection: activeDraft.hookVisualDirection,
        sections: activeDraft.sections,
        closingCta: activeDraft.closingCta,
        ctaType: activeDraft.ctaType,
        bRollNotes: activeDraft.bRollNotes,
        pacingNotes: activeDraft.pacingNotes,
        advanceToScripting: true,
      };
      if (onSaveScript) {
        await onSaveScript(activeDraft.videoId, payload);
      }
      setSaveMessage(
        `Saved script (${metrics.wordCount} words · ${formatDurationLabel(metrics.estimatedDurationSeconds)})`,
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-studio-base text-studio-text-primary antialiased">
      <TopNav />

      <main id="main-content" tabIndex={-1} className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center space-x-2 text-xs font-mono uppercase tracking-wider text-studio-accent-cyan">
              <FileEdit className="w-4 h-4" />
              <span>Teleprompter &amp; Multi-Section Studio</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">
              Script Editor &amp; AI Co-Writer
            </h1>
            <p className="text-sm text-studio-text-secondary">
              Craft high-retention hooks, body chapters, visual cues, and CTAs with live speaking duration metrics and AI rewrites.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <select
              aria-label="Active Video Script"
              value={activeDraft?.videoId ?? ''}
              onChange={(e) => setActiveVideoId(e.target.value)}
              className="px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary max-w-xs"
            >
              {visibleDrafts.map((draft) => (
                <option key={draft.videoId} value={draft.videoId}>
                  {draft.title}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={isSaving || !activeDraft}
              className="inline-flex items-center space-x-2 px-4 py-2 rounded-lg bg-studio-accent-emerald text-studio-base text-sm font-semibold hover:opacity-90 disabled:opacity-60"
            >
              <Save className="w-4 h-4" />
              <span>{isSaving ? 'Saving...' : 'Save Script Draft'}</span>
            </button>
          </div>
        </div>

        {saveMessage && (
          <div
            role="status"
            className="p-3 rounded-xl bg-studio-accent-emerald/10 border border-studio-accent-emerald/30 text-xs font-mono text-studio-accent-emerald"
          >
            {saveMessage}
          </div>
        )}

        {!activeDraft ? (
          <div className="glass-panel rounded-xl p-8 text-center text-sm text-studio-text-muted">
            No scripts available for the active channel scope.
          </div>
        ) : (
          <>
            {/* AI Script Generation + Live Timing Metrics */}
            <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <form
                onSubmit={(e) => void handleGenerateFullScript(e)}
                aria-label="AI Script Generator"
                className="lg:col-span-8 glass-panel rounded-xl p-4 flex flex-col sm:flex-row items-stretch sm:items-center gap-3"
              >
                <input
                  type="text"
                  value={aiOutline}
                  onChange={(e) => setAiOutline(e.target.value)}
                  placeholder="Outline bullet points or angle for AI draft expansion..."
                  aria-label="Script AI Outline"
                  className="flex-1 px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary placeholder:text-studio-text-muted"
                />
                <select
                  aria-label="Target Minutes"
                  value={targetMinutes}
                  onChange={(e) => setTargetMinutes(Number(e.target.value))}
                  className="px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm font-mono text-studio-text-primary"
                >
                  <option value={3}>3 min</option>
                  <option value={8}>8 min</option>
                  <option value={12}>12 min</option>
                </select>
                <button
                  type="submit"
                  disabled={isGenerating}
                  className="inline-flex items-center justify-center space-x-2 px-4 py-2 rounded-lg bg-studio-accent-cyan text-studio-base text-xs font-semibold hover:opacity-90 disabled:opacity-60"
                >
                  <Sparkles className="w-4 h-4" />
                  <span>{isGenerating ? 'Generating...' : 'Generate AI Script'}</span>
                </button>
              </form>

              <div
                aria-label="Script Timing Metrics"
                className="lg:col-span-4 glass-panel rounded-xl p-4 flex items-center justify-around"
              >
                <div className="text-center">
                  <div className="text-xl font-bold font-mono tabular-nums text-studio-text-primary">
                    {metrics.wordCount}
                  </div>
                  <div className="text-[11px] font-mono text-studio-text-muted uppercase">
                    Words
                  </div>
                </div>
                <div className="h-8 w-px bg-studio-border-subtle" />
                <div className="text-center">
                  <div className="inline-flex items-center space-x-1 text-xl font-bold font-mono tabular-nums text-studio-accent-cyan">
                    <Clock className="w-4 h-4" />
                    <span>{formatDurationLabel(metrics.estimatedDurationSeconds)}</span>
                  </div>
                  <div className="text-[11px] font-mono text-studio-text-muted uppercase">
                    Est. Runtime
                  </div>
                </div>
              </div>
            </section>

            {/* Main Script Canvas + B-Roll Sidebar */}
            <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-8 space-y-5">
                {/* Opening Hook */}
                <div className="glass-panel rounded-xl p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="opening-hook-input"
                      className="text-xs font-bold uppercase tracking-wider text-studio-accent-red"
                    >
                      Opening Hook (First 15 Seconds)
                    </label>
                    <button
                      type="button"
                      onClick={() => void handleRewriteHook()}
                      disabled={isGenerating}
                      className="inline-flex items-center space-x-1.5 px-3 py-1 rounded-lg bg-studio-accent-cyan/10 hover:bg-studio-accent-cyan/20 border border-studio-accent-cyan/30 text-xs font-semibold text-studio-accent-cyan transition-colors"
                    >
                      <Wand2 className="w-3.5 h-3.5" />
                      <span>AI Rewrite Hook</span>
                    </button>
                  </div>

                  <textarea
                    id="opening-hook-input"
                    aria-label="Opening Hook"
                    rows={3}
                    value={activeDraft.openingHook}
                    onChange={(e) =>
                      updateActiveDraft((prev) => ({ ...prev, openingHook: e.target.value }))
                    }
                    className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary leading-relaxed"
                  />
                </div>

                {/* Body Sections */}
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-semibold">
                      Body Sections ({activeDraft.sections.length})
                    </h2>
                    <button
                      type="button"
                      onClick={handleAddSection}
                      className="inline-flex items-center space-x-1 px-3 py-1.5 rounded-lg bg-studio-surface-2 hover:bg-studio-surface-1 border border-studio-border-medium text-xs font-medium text-studio-text-primary"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add Section</span>
                    </button>
                  </div>

                  {activeDraft.sections.map((section, idx) => (
                    <div
                      key={`${activeDraft.videoId}-sec-${idx}`}
                      className="glass-panel rounded-xl p-5 space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <input
                          type="text"
                          aria-label={`Section ${idx + 1} Heading`}
                          value={section.heading}
                          onChange={(e) =>
                            updateActiveDraft((prev) => ({
                              ...prev,
                              sections: prev.sections.map((s, sIdx) =>
                                sIdx === idx ? { ...s, heading: e.target.value } : s,
                              ),
                            }))
                          }
                          className="flex-1 min-w-[200px] px-3 py-1.5 rounded-lg bg-studio-surface-2 border border-studio-border-subtle text-sm font-semibold text-studio-text-primary"
                        />

                        <div className="flex items-center space-x-2">
                          <button
                            type="button"
                            onClick={() => void handleTightenSection(idx)}
                            disabled={isGenerating}
                            aria-label={`AI Tighten Section ${idx + 1}`}
                            className="inline-flex items-center space-x-1 px-2.5 py-1 rounded-lg bg-studio-accent-amber/10 hover:bg-studio-accent-amber/20 border border-studio-accent-amber/30 text-xs font-semibold text-studio-accent-amber"
                          >
                            <Wand2 className="w-3 h-3" />
                            <span>AI Tighten</span>
                          </button>

                          {activeDraft.sections.length > 1 && (
                            <button
                              type="button"
                              onClick={() => handleRemoveSection(idx)}
                              aria-label={`Remove Section ${idx + 1}`}
                              className="p-1.5 rounded-lg bg-studio-surface-2 text-studio-text-muted hover:text-studio-accent-red"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      <textarea
                        rows={4}
                        aria-label={`Section ${idx + 1} Script`}
                        value={section.spokenScript}
                        onChange={(e) =>
                          updateActiveDraft((prev) => ({
                            ...prev,
                            sections: prev.sections.map((s, sIdx) =>
                              sIdx === idx ? { ...s, spokenScript: e.target.value } : s,
                            ),
                          }))
                        }
                        className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary leading-relaxed"
                      />
                    </div>
                  ))}
                </div>

                {/* Closing CTA */}
                <div className="glass-panel rounded-xl p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="closing-cta-input"
                      className="text-xs font-bold uppercase tracking-wider text-studio-accent-emerald"
                    >
                      Closing Call to Action
                    </label>
                    <select
                      aria-label="CTA Type"
                      value={activeDraft.ctaType}
                      onChange={(e) =>
                        updateActiveDraft((prev) => ({
                          ...prev,
                          ctaType: e.target.value as VideoScriptDraftView['ctaType'],
                        }))
                      }
                      className="px-2.5 py-1 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-xs font-mono text-studio-text-primary"
                    >
                      <option value="NEXT_VIDEO">NEXT_VIDEO</option>
                      <option value="SUBSCRIBE">SUBSCRIBE</option>
                      <option value="COMMENT">COMMENT</option>
                      <option value="LEAD_MAGNET">LEAD_MAGNET</option>
                      <option value="PRODUCT">PRODUCT</option>
                    </select>
                  </div>

                  <textarea
                    id="closing-cta-input"
                    aria-label="Closing CTA"
                    rows={2}
                    value={activeDraft.closingCta}
                    onChange={(e) =>
                      updateActiveDraft((prev) => ({ ...prev, closingCta: e.target.value }))
                    }
                    className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary"
                  />
                </div>
              </div>

              {/* Right Column: B-Roll & Pacing Notes */}
              <div className="lg:col-span-4 space-y-4">
                <div className="glass-panel rounded-xl p-5 space-y-3" aria-label="B-Roll Cues">
                  <div className="flex items-center space-x-2">
                    <Film className="w-4 h-4 text-studio-accent-cyan" />
                    <h2 className="text-sm font-semibold">B-Roll &amp; Visual Cues</h2>
                  </div>

                  <ul className="space-y-1.5 text-xs">
                    {activeDraft.bRollNotes.map((cue, idx) => (
                      <li
                        key={`${cue}-${idx}`}
                        className="p-2.5 rounded-lg bg-studio-surface-2/70 border border-studio-border-subtle text-studio-text-secondary"
                      >
                        {cue}
                      </li>
                    ))}
                  </ul>

                  <div className="flex items-center gap-2 pt-1">
                    <input
                      type="text"
                      value={newBRollCue}
                      onChange={(e) => setNewBRollCue(e.target.value)}
                      placeholder="Add B-roll visual shot..."
                      aria-label="New B-Roll Cue"
                      className="flex-1 px-2.5 py-1.5 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-xs text-studio-text-primary"
                    />
                    <button
                      type="button"
                      onClick={handleAddBRoll}
                      className="px-3 py-1.5 rounded-lg bg-studio-surface-2 hover:bg-studio-surface-1 border border-studio-border-medium text-xs font-semibold text-studio-accent-cyan"
                    >
                      Add Cue
                    </button>
                  </div>
                </div>
              </div>
            </section>
          </>
        )}
      </main>
    </div>
  );
};
