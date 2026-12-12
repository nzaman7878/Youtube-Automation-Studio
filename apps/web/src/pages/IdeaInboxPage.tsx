import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  VideoPipelineStatus,
  computeIdeaCompositeScore,
  type IdeaFormat,
} from '@yt-studio/shared';
import {
  Archive,
  ArrowUpRight,
  Columns3,
  Lightbulb,
  Plus,
  Search,
  Sparkles,
  Star,
  TrendingUp,
} from 'lucide-react';
import { TopNav } from '../components/layout/TopNav';
import { useChannelStore } from '../stores/channel.store';

export interface IdeaInboxItemView {
  id: string;
  runId?: string;
  channelId: string;
  topic: string;
  titleHook: string;
  premise: string;
  targetFormat: IdeaFormat;
  curiosityScore: number;
  demandScore: number;
  noveltyScore: number;
  ctrPotentialScore: number;
  rationale: string;
  suggestedKeywords: string[];
  recommended: boolean;
  promoted?: boolean;
  archived?: boolean;
  createdAt: string;
}

export const DEFAULT_DEMO_IDEA_INBOX: readonly IdeaInboxItemView[] = [
  {
    id: 'idea-inbox-1',
    runId: 'run-idea-78-1',
    channelId: 'ch-demo-1',
    topic: 'AI Agents in Production',
    titleHook: 'Why 90% of AI Agents Fail in Production (And Our Fixed Architecture)',
    premise:
      'Break down stateful LangGraph checkpoints, deterministic retry policies, and strict token guardrails.',
    targetFormat: 'LONG_FORM',
    curiosityScore: 92,
    demandScore: 88,
    noveltyScore: 86,
    ctrPotentialScore: 94,
    rationale: 'Strong curiosity gap backed by rising developer search demand for reliable AI agents.',
    suggestedKeywords: ['langgraph', 'ai agents', 'production'],
    recommended: true,
    createdAt: '2026-12-07T10:00:00.000Z',
  },
  {
    id: 'idea-inbox-2',
    runId: 'run-idea-78-2',
    channelId: 'ch-demo-2',
    topic: 'Webhook Security',
    titleHook: 'Stop Unsigned Webhooks in 45 Seconds With HMAC-SHA256',
    premise:
      'Fast hands-on walkthrough verifying timestamp replay windows and timing-safe signatures in Express.',
    targetFormat: 'SHORTS',
    curiosityScore: 84,
    demandScore: 80,
    noveltyScore: 82,
    ctrPotentialScore: 88,
    rationale: 'Concise vertical demo suited for Shorts developer reach.',
    suggestedKeywords: ['webhooks', 'security', 'nodejs'],
    recommended: true,
    createdAt: '2026-12-07T09:15:00.000Z',
  },
  {
    id: 'idea-inbox-3',
    channelId: 'ch-demo-1',
    topic: 'YouTube API Quotas',
    titleHook: 'How We Never Hit YouTube 10k Daily Quota Limits Again',
    premise:
      'Explain playlistItems.list batching vs search.list cost, Redis cache-aside, and upload reservations.',
    targetFormat: 'SERIES',
    curiosityScore: 76,
    demandScore: 74,
    noveltyScore: 79,
    ctrPotentialScore: 75,
    rationale: 'Niche engineering breakdown with steady developer interest.',
    suggestedKeywords: ['youtube api', 'redis', 'caching'],
    recommended: false,
    createdAt: '2026-12-06T16:40:00.000Z',
  },
];

export interface GenerateIdeasPayload {
  topic: string;
  channelId: string;
  preferredFormat?: IdeaFormat;
}

export interface IdeaInboxPageProps {
  initialIdeas?: readonly IdeaInboxItemView[];
  onGenerateIdeas?: (
    input: GenerateIdeasPayload,
  ) => Promise<IdeaInboxItemView[] | void>;
  onPromoteIdea?: (
    idea: IdeaInboxItemView,
    targetStatus: VideoPipelineStatus,
  ) => Promise<void>;
}

export const IdeaInboxPage: React.FC<IdeaInboxPageProps> = ({
  initialIdeas = DEFAULT_DEMO_IDEA_INBOX,
  onGenerateIdeas,
  onPromoteIdea,
}) => {
  const { channels, selectedChannelId } = useChannelStore();
  const [ideas, setIdeas] = useState<readonly IdeaInboxItemView[]>(initialIdeas);
  const [searchQuery, setSearchQuery] = useState('');
  const [formatFilter, setFormatFilter] = useState<'ALL' | IdeaFormat>('ALL');
  const [minScore, setMinScore] = useState<number>(0);
  const [recommendedOnly, setRecommendedOnly] = useState(false);
  const [selectedIdeaId, setSelectedIdeaId] = useState<string>(initialIdeas[0]?.id ?? '');

  const [genTopic, setGenTopic] = useState('');
  const [genFormat, setGenFormat] = useState<IdeaFormat>('LONG_FORM');
  const [isGenerating, setIsGenerating] = useState(false);

  const [showManualForm, setShowManualForm] = useState(false);
  const [manualTitle, setManualTitle] = useState('');
  const [manualPremise, setManualPremise] = useState('');
  const [manualFormat, setManualFormat] = useState<IdeaFormat>('LONG_FORM');
  const [promoteStage, setPromoteStage] = useState<VideoPipelineStatus>(
    VideoPipelineStatus.IDEA,
  );
  const [isPromoting, setIsPromoting] = useState(false);

  const channelLookup = useMemo(() => {
    const map = new Map<string, string>();
    for (const ch of channels) map.set(ch.id, ch.title);
    return map;
  }, [channels]);

  const rankedIdeas = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return ideas
      .filter((item) => {
        if (item.archived) return false;
        if (selectedChannelId !== 'ALL' && item.channelId !== selectedChannelId) {
          return false;
        }
        if (formatFilter !== 'ALL' && item.targetFormat !== formatFilter) return false;
        if (recommendedOnly && !item.recommended) return false;
        const composite = computeIdeaCompositeScore(item);
        if (composite < minScore) return false;
        if (!q) return true;
        return (
          item.titleHook.toLowerCase().includes(q) ||
          item.topic.toLowerCase().includes(q) ||
          item.premise.toLowerCase().includes(q) ||
          item.suggestedKeywords.some((k) => k.toLowerCase().includes(q))
        );
      })
      .slice()
      .sort((a, b) => computeIdeaCompositeScore(b) - computeIdeaCompositeScore(a));
  }, [ideas, selectedChannelId, formatFilter, recommendedOnly, minScore, searchQuery]);

  const activeIdea =
    rankedIdeas.find((i) => i.id === selectedIdeaId) ?? rankedIdeas[0] ?? null;

  const updateScore = (
    ideaId: string,
    field: 'curiosityScore' | 'demandScore' | 'noveltyScore' | 'ctrPotentialScore',
    value: number,
  ) => {
    setIdeas((prev) =>
      prev.map((item) =>
        item.id === ideaId ? { ...item, [field]: Math.max(0, Math.min(100, value)) } : item,
      ),
    );
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTopic = genTopic.trim();
    if (!cleanTopic) return;
    const targetChannel =
      selectedChannelId !== 'ALL' ? selectedChannelId : (channels[0]?.id ?? 'ch-demo-1');

    setIsGenerating(true);
    try {
      const generated = onGenerateIdeas
        ? await onGenerateIdeas({
            topic: cleanTopic,
            channelId: targetChannel,
            preferredFormat: genFormat,
          })
        : undefined;

      const createdItems: IdeaInboxItemView[] =
        generated && generated.length > 0
          ? generated
          : [
              {
                id: `idea-gen-${Date.now()}`,
                channelId: targetChannel,
                topic: cleanTopic,
                titleHook: `${cleanTopic}: Architecture & Live Benchmarks`,
                premise: `Deep dive exploring ${cleanTopic} with end-to-end production code.`,
                targetFormat: genFormat,
                curiosityScore: 86,
                demandScore: 82,
                noveltyScore: 85,
                ctrPotentialScore: 88,
                rationale: 'Generated AI candidate aligned with channel technical audience.',
                suggestedKeywords: [cleanTopic.toLowerCase()],
                recommended: true,
                createdAt: new Date().toISOString(),
              },
            ];

      setIdeas((prev) => [...createdItems, ...prev]);
      if (createdItems[0]) setSelectedIdeaId(createdItems[0].id);
      setGenTopic('');
    } finally {
      setIsGenerating(false);
    }
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = manualTitle.trim();
    const cleanPremise = manualPremise.trim();
    if (!cleanTitle || !cleanPremise) return;

    const targetChannel =
      selectedChannelId !== 'ALL' ? selectedChannelId : (channels[0]?.id ?? 'ch-demo-1');
    const newItem: IdeaInboxItemView = {
      id: `idea-manual-${Date.now()}`,
      channelId: targetChannel,
      topic: 'Manual Concept',
      titleHook: cleanTitle,
      premise: cleanPremise,
      targetFormat: manualFormat,
      curiosityScore: 78,
      demandScore: 75,
      noveltyScore: 80,
      ctrPotentialScore: 82,
      rationale: 'Creator-submitted inbox concept ready for scoring & validation.',
      suggestedKeywords: [],
      recommended: false,
      createdAt: new Date().toISOString(),
    };

    setIdeas((prev) => [newItem, ...prev]);
    setSelectedIdeaId(newItem.id);
    setManualTitle('');
    setManualPremise('');
    setShowManualForm(false);
  };

  const handlePromote = async (idea: IdeaInboxItemView) => {
    setIsPromoting(true);
    try {
      if (onPromoteIdea) {
        await onPromoteIdea(idea, promoteStage);
      }
      setIdeas((prev) =>
        prev.map((item) =>
          item.id === idea.id ? { ...item, promoted: true } : item,
        ),
      );
    } finally {
      setIsPromoting(false);
    }
  };

  const handleArchive = (ideaId: string) => {
    setIdeas((prev) =>
      prev.map((item) =>
        item.id === ideaId ? { ...item, archived: true } : item,
      ),
    );
  };

  return (
    <div className="min-h-screen bg-studio-base text-studio-text-primary antialiased">
      <TopNav />

      <main id="main-content" tabIndex={-1} className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center space-x-2 text-xs font-mono uppercase tracking-wider text-studio-accent-amber">
              <Lightbulb className="w-4 h-4" />
              <span>AI Concept Scoring &amp; Validation</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">
              Idea Inbox &amp; Viral Scoring
            </h1>
            <p className="text-sm text-studio-text-secondary">
              Evaluate AI-generated and manual video hooks by curiosity, search demand, novelty, and CTR potential before promoting to your pipeline.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Link
              to="/pipeline"
              className="inline-flex items-center space-x-1.5 px-3 py-2 rounded-lg bg-studio-surface-2 hover:bg-studio-surface-1 border border-studio-border-medium text-xs font-semibold text-studio-text-primary transition-colors"
            >
              <Columns3 className="w-3.5 h-3.5 text-studio-accent-cyan" />
              <span>View Pipeline Board</span>
            </Link>
            <button
              type="button"
              onClick={() => setShowManualForm((prev) => !prev)}
              className="inline-flex items-center space-x-1.5 px-4 py-2 rounded-lg bg-studio-accent-red hover:bg-studio-accent-red-hover text-white text-xs font-semibold shadow-glow-red transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Manual Idea</span>
            </button>
          </div>
        </div>

        {/* AI Idea Generation Bar */}
        <form
          onSubmit={(e) => void handleGenerate(e)}
          aria-label="AI Idea Generator"
          className="glass-panel rounded-xl p-4 flex flex-col md:flex-row items-stretch md:items-center gap-3"
        >
          <input
            type="text"
            value={genTopic}
            onChange={(e) => setGenTopic(e.target.value)}
            placeholder="Enter research topic to generate scored YouTube concepts..."
            aria-label="Generate Topic"
            className="flex-1 px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary placeholder:text-studio-text-muted focus:outline-none focus:border-studio-accent-cyan"
          />
          <select
            aria-label="Preferred Format"
            value={genFormat}
            onChange={(e) => setGenFormat(e.target.value as IdeaFormat)}
            className="px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary"
          >
            <option value="LONG_FORM">Long Form</option>
            <option value="SHORTS">Shorts</option>
            <option value="SERIES">Series</option>
          </select>
          <button
            type="submit"
            disabled={isGenerating}
            className="inline-flex items-center justify-center space-x-2 px-4 py-2 rounded-lg bg-studio-accent-cyan text-studio-base text-sm font-semibold hover:opacity-90 disabled:opacity-60"
          >
            <Sparkles className="w-4 h-4" />
            <span>{isGenerating ? 'Generating...' : 'Generate Scored Ideas'}</span>
          </button>
        </form>

        {showManualForm && (
          <form
            onSubmit={handleManualSubmit}
            aria-label="Manual Idea Form"
            className="glass-panel rounded-xl p-5 grid grid-cols-1 md:grid-cols-12 gap-4 items-end"
          >
            <div className="md:col-span-5 space-y-1">
              <label
                htmlFor="manual-idea-title"
                className="block text-xs font-medium text-studio-text-secondary"
              >
                Title Hook
              </label>
              <input
                id="manual-idea-title"
                type="text"
                required
                value={manualTitle}
                onChange={(e) => setManualTitle(e.target.value)}
                placeholder="High-curiosity video title hook..."
                className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary"
              />
            </div>
            <div className="md:col-span-4 space-y-1">
              <label
                htmlFor="manual-idea-premise"
                className="block text-xs font-medium text-studio-text-secondary"
              >
                Core Premise
              </label>
              <input
                id="manual-idea-premise"
                type="text"
                required
                value={manualPremise}
                onChange={(e) => setManualPremise(e.target.value)}
                placeholder="Key angle and viewer payoff..."
                className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary"
              />
            </div>
            <div className="md:col-span-2 space-y-1">
              <label
                htmlFor="manual-idea-format"
                className="block text-xs font-medium text-studio-text-secondary"
              >
                Format
              </label>
              <select
                id="manual-idea-format"
                value={manualFormat}
                onChange={(e) => setManualFormat(e.target.value as IdeaFormat)}
                className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary"
              >
                <option value="LONG_FORM">LONG_FORM</option>
                <option value="SHORTS">SHORTS</option>
                <option value="SERIES">SERIES</option>
              </select>
            </div>
            <div className="md:col-span-1">
              <button
                type="submit"
                className="w-full px-3 py-2 rounded-lg bg-studio-accent-emerald text-studio-base text-xs font-semibold hover:opacity-90"
              >
                Save
              </button>
            </div>
          </form>
        )}

        {/* Filters */}
        <section className="glass-panel rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2">
            {(['ALL', 'LONG_FORM', 'SHORTS', 'SERIES'] as const).map((fmt) => (
              <button
                key={fmt}
                type="button"
                onClick={() => setFormatFilter(fmt)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                  formatFilter === fmt
                    ? 'bg-studio-accent-amber/15 text-studio-accent-amber border-studio-accent-amber/40'
                    : 'bg-studio-surface-2 text-studio-text-secondary border-studio-border-subtle hover:text-studio-text-primary'
                }`}
              >
                {fmt}
              </button>
            ))}

            <select
              aria-label="Minimum Score"
              value={minScore}
              onChange={(e) => setMinScore(Number(e.target.value))}
              className="px-3 py-1.5 rounded-lg bg-studio-surface-2 border border-studio-border-subtle text-xs text-studio-text-primary"
            >
              <option value={0}>Score: All</option>
              <option value={75}>Score: 75+</option>
              <option value={85}>Score: 85+</option>
              <option value={90}>Score: 90+</option>
            </select>

            <label className="inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-studio-surface-2 border border-studio-border-subtle text-xs text-studio-text-secondary cursor-pointer">
              <input
                type="checkbox"
                checked={recommendedOnly}
                onChange={(e) => setRecommendedOnly(e.target.checked)}
              />
              <span>Recommended Only</span>
            </label>
          </div>

          <div className="relative w-full lg:w-72">
            <Search className="w-4 h-4 text-studio-text-muted absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter hooks or keywords..."
              aria-label="Search ideas"
              className="w-full pl-9 pr-3 py-1.5 rounded-lg bg-studio-surface-2 border border-studio-border-subtle text-sm text-studio-text-primary placeholder:text-studio-text-muted focus:outline-none focus:border-studio-accent-cyan"
            />
          </div>
        </section>

        {/* Split Inbox List + Scoring Breakdown */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 glass-panel rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-studio-border-subtle flex items-center justify-between">
              <h2 className="text-sm font-semibold">Ranked Ideas ({rankedIdeas.length})</h2>
              <TrendingUp className="w-4 h-4 text-studio-accent-emerald" />
            </div>

            {rankedIdeas.length === 0 ? (
              <div className="p-8 text-center text-sm text-studio-text-muted">
                No ideas match your current score and format filters.
              </div>
            ) : (
              <ul className="divide-y divide-studio-border-subtle">
                {rankedIdeas.map((idea) => {
                  const composite = computeIdeaCompositeScore(idea);
                  const selected = activeIdea?.id === idea.id;

                  return (
                    <li key={idea.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedIdeaId(idea.id)}
                        className={`w-full text-left px-4 py-3.5 transition-colors flex items-start justify-between gap-4 ${
                          selected
                            ? 'bg-studio-surface-2/80 border-l-2 border-studio-accent-amber'
                            : 'hover:bg-studio-surface-1/60'
                        }`}
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex items-center space-x-2">
                            <span className="font-semibold text-sm text-studio-text-primary">
                              {idea.titleHook}
                            </span>
                            {idea.recommended && (
                              <Star className="w-3.5 h-3.5 text-studio-accent-amber fill-studio-accent-amber shrink-0" />
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-studio-text-muted">
                            <span>{idea.targetFormat}</span>
                            <span>•</span>
                            <span>{channelLookup.get(idea.channelId) ?? idea.channelId}</span>
                            {idea.promoted && (
                              <span className="px-1.5 py-0.5 rounded bg-studio-accent-emerald/15 text-studio-accent-emerald">
                                Promoted
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="shrink-0 text-right">
                          <div className="text-lg font-bold font-mono tabular-nums text-studio-accent-emerald">
                            {composite}
                          </div>
                          <div className="text-[10px] font-mono text-studio-text-muted uppercase">
                            Score
                          </div>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div
            className="lg:col-span-5 glass-panel rounded-xl p-5 space-y-4"
            aria-label="Idea Scoring Inspector"
          >
            {!activeIdea ? (
              <p className="text-sm text-studio-text-muted">
                Select an idea to inspect and adjust its viral rubric scores.
              </p>
            ) : (
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-3 border-b border-studio-border-subtle pb-3">
                  <div className="space-y-1 min-w-0">
                    <div className="text-xs font-mono text-studio-accent-cyan">
                      {activeIdea.topic} · {activeIdea.targetFormat}
                    </div>
                    <h3 className="font-bold text-base leading-snug">
                      {activeIdea.titleHook}
                    </h3>
                  </div>
                  <div className="px-3 py-1.5 rounded-lg bg-studio-accent-emerald/10 border border-studio-accent-emerald/30 text-center shrink-0">
                    <div className="text-xl font-bold font-mono tabular-nums text-studio-accent-emerald">
                      {computeIdeaCompositeScore(activeIdea)}
                    </div>
                    <div className="text-[10px] font-mono text-studio-text-muted">
                      COMPOSITE
                    </div>
                  </div>
                </div>

                <p className="text-xs text-studio-text-secondary leading-relaxed">
                  {activeIdea.premise}
                </p>

                <div className="p-3 rounded-lg bg-studio-surface-2/70 border border-studio-border-subtle text-xs text-studio-text-secondary">
                  <span className="font-semibold text-studio-text-primary block mb-1">
                    Scoring Rationale
                  </span>
                  {activeIdea.rationale}
                </div>

                {/* Interactive Scoring Sliders */}
                <div className="space-y-3">
                  {(
                    [
                      { key: 'curiosityScore', label: 'Curiosity Score', weight: '25%' },
                      { key: 'demandScore', label: 'Demand Score', weight: '25%' },
                      { key: 'noveltyScore', label: 'Novelty Score', weight: '20%' },
                      { key: 'ctrPotentialScore', label: 'CTR Potential Score', weight: '30%' },
                    ] as const
                  ).map(({ key, label, weight }) => (
                    <div key={key} className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <label htmlFor={`slider-${key}`} className="text-studio-text-secondary">
                          {label} ({weight})
                        </label>
                        <span className="font-mono font-semibold text-studio-text-primary">
                          {activeIdea[key]}
                        </span>
                      </div>
                      <input
                        id={`slider-${key}`}
                        aria-label={label}
                        type="range"
                        min={0}
                        max={100}
                        value={activeIdea[key]}
                        onChange={(e) =>
                          updateScore(activeIdea.id, key, Number(e.target.value))
                        }
                        className="w-full accent-cyan-400"
                      />
                    </div>
                  ))}
                </div>

                {/* Promotion Actions */}
                <div className="pt-3 border-t border-studio-border-subtle space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="promote-target-stage"
                      className="text-xs font-medium text-studio-text-secondary"
                    >
                      Target Pipeline Stage
                    </label>
                    <select
                      id="promote-target-stage"
                      aria-label="Target Pipeline Stage"
                      value={promoteStage}
                      onChange={(e) =>
                        setPromoteStage(e.target.value as VideoPipelineStatus)
                      }
                      className="px-2.5 py-1.5 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-xs font-mono text-studio-text-primary"
                    >
                      <option value={VideoPipelineStatus.IDEA}>IDEA</option>
                      <option value={VideoPipelineStatus.RESEARCH}>RESEARCH</option>
                      <option value={VideoPipelineStatus.SCRIPTING}>SCRIPTING</option>
                    </select>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handlePromote(activeIdea)}
                      disabled={isPromoting || Boolean(activeIdea.promoted)}
                      className="flex-1 inline-flex items-center justify-center space-x-1.5 px-4 py-2 rounded-lg bg-studio-accent-emerald text-studio-base text-xs font-semibold hover:opacity-90 disabled:opacity-60"
                    >
                      <ArrowUpRight className="w-4 h-4" />
                      <span>
                        {activeIdea.promoted
                          ? 'Promoted to Pipeline'
                          : isPromoting
                            ? 'Promoting...'
                            : 'Promote to Pipeline'}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleArchive(activeIdea.id)}
                      aria-label="Archive Idea"
                      className="p-2 rounded-lg bg-studio-surface-2 hover:bg-studio-surface-1 border border-studio-border-medium text-studio-text-muted hover:text-studio-accent-red transition-colors"
                      title="Archive idea"
                    >
                      <Archive className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </section>
      </main>
    </div>
  );
};
