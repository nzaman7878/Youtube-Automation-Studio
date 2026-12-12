import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { PrivacyStatus, VideoPipelineStatus } from '@yt-studio/shared';
import {
  ArrowRight,
  BarChart3,
  CalendarClock,
  CalendarDays,
  Columns3,
  FileEdit,
  FlaskConical,
  FolderOpen,
  GripVertical,
  Lightbulb,
  MessageSquare,
  Plus,
  Radar,
  Search,
  Sparkles,
  Tag,
  UploadCloud,
} from 'lucide-react';
import { TopNav } from '../components/layout/TopNav';
import { useChannelStore } from '../stores/channel.store';

export interface PipelineBoardCardView {
  id: string;
  channelId: string;
  channelTitle?: string;
  youtubeVideoId?: string;
  title: string;
  description?: string;
  status: VideoPipelineStatus;
  privacyStatus: PrivacyStatus;
  tags: string[];
  scheduledPublishTime?: string;
  uploadProgressPercent?: number;
}

export const PIPELINE_KANBAN_COLUMNS: ReadonlyArray<{
  status: VideoPipelineStatus;
  label: string;
  accentClass: string;
}> = [
  { status: VideoPipelineStatus.IDEA, label: 'Ideas', accentClass: 'border-t-studio-text-secondary' },
  { status: VideoPipelineStatus.RESEARCH, label: 'Research', accentClass: 'border-t-studio-accent-cyan' },
  { status: VideoPipelineStatus.SCRIPTING, label: 'Scripting', accentClass: 'border-t-studio-accent-cyan' },
  { status: VideoPipelineStatus.ASSET_PREPARATION, label: 'Assets', accentClass: 'border-t-studio-accent-amber' },
  { status: VideoPipelineStatus.SEO_REVIEW, label: 'SEO Review', accentClass: 'border-t-studio-accent-amber' },
  { status: VideoPipelineStatus.SCHEDULED, label: 'Scheduled', accentClass: 'border-t-studio-accent-emerald' },
  { status: VideoPipelineStatus.PUBLISHED, label: 'Published', accentClass: 'border-t-studio-accent-emerald' },
  { status: VideoPipelineStatus.FAILED, label: 'Failed', accentClass: 'border-t-studio-accent-red' },
];

export const DEFAULT_DEMO_PIPELINE_CARDS: readonly PipelineBoardCardView[] = [
  {
    id: 'vid-kanban-1',
    channelId: 'ch-demo-1',
    channelTitle: 'Creator Lab Main',
    title: 'LangGraph Multi-Agent Orchestration in TypeScript',
    description: 'Deep dive into state graphs and human approval gates.',
    status: VideoPipelineStatus.IDEA,
    privacyStatus: PrivacyStatus.PRIVATE,
    tags: ['langgraph', 'typescript'],
  },
  {
    id: 'vid-kanban-2',
    channelId: 'ch-demo-1',
    channelTitle: 'Creator Lab Main',
    title: 'YouTube Quota Circuit Breaker Architecture',
    status: VideoPipelineStatus.SCRIPTING,
    privacyStatus: PrivacyStatus.PRIVATE,
    tags: ['youtube-api', 'redis'],
  },
  {
    id: 'vid-kanban-3',
    channelId: 'ch-demo-2',
    channelTitle: 'Creator Lab Shorts',
    title: '60s n8n HMAC Webhook Signing Tip',
    status: VideoPipelineStatus.SEO_REVIEW,
    privacyStatus: PrivacyStatus.PRIVATE,
    tags: ['n8n', 'security'],
  },
  {
    id: 'vid-kanban-4',
    channelId: 'ch-demo-1',
    channelTitle: 'Creator Lab Main',
    youtubeVideoId: 'dQw4w9WgXcQ',
    title: 'MERN + Docker Production Hardening Walkthrough',
    status: VideoPipelineStatus.SCHEDULED,
    privacyStatus: PrivacyStatus.PRIVATE,
    tags: ['docker', 'production'],
    scheduledPublishTime: '2026-12-10T16:00:00.000Z',
    uploadProgressPercent: 100,
  },
];

const NEXT_STAGE_MAP: Partial<Record<VideoPipelineStatus, VideoPipelineStatus>> = {
  [VideoPipelineStatus.IDEA]: VideoPipelineStatus.RESEARCH,
  [VideoPipelineStatus.RESEARCH]: VideoPipelineStatus.SCRIPTING,
  [VideoPipelineStatus.SCRIPTING]: VideoPipelineStatus.ASSET_PREPARATION,
  [VideoPipelineStatus.ASSET_PREPARATION]: VideoPipelineStatus.SEO_REVIEW,
  [VideoPipelineStatus.SEO_REVIEW]: VideoPipelineStatus.SCHEDULED,
};

export interface CreatePipelineCardPayload {
  channelId: string;
  title: string;
  description?: string;
  status: VideoPipelineStatus;
}

export interface PipelineBoardPageProps {
  initialCards?: readonly PipelineBoardCardView[];
  onCreateCard?: (
    input: CreatePipelineCardPayload,
  ) => Promise<PipelineBoardCardView | void>;
  onMoveCardStage?: (
    videoId: string,
    targetStatus: VideoPipelineStatus,
  ) => Promise<PipelineBoardCardView | void>;
}

export const PipelineBoardPage: React.FC<PipelineBoardPageProps> = ({
  initialCards = DEFAULT_DEMO_PIPELINE_CARDS,
  onCreateCard,
  onMoveCardStage,
}) => {
  const { channels, selectedChannelId } = useChannelStore();
  const [cards, setCards] = useState<readonly PipelineBoardCardView[]>(initialCards);
  const [searchQuery, setSearchQuery] = useState('');
  const [draggedCardId, setDraggedCardId] = useState<string | null>(null);
  const [dragOverStage, setDragOverStage] = useState<VideoPipelineStatus | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const [showNewForm, setShowNewForm] = useState(false);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftDescription, setDraftDescription] = useState('');
  const [draftStage, setDraftStage] = useState<VideoPipelineStatus>(VideoPipelineStatus.IDEA);
  const [draftChannelId, setDraftChannelId] = useState<string>(
    channels[0]?.id ?? 'ch-demo-1',
  );
  const [isSubmitting, setIsSubmitting] = useState(false);

  const visibleCards = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return cards.filter((card) => {
      if (selectedChannelId !== 'ALL' && card.channelId !== selectedChannelId) {
        return false;
      }
      if (!q) return true;
      return (
        card.title.toLowerCase().includes(q) ||
        (card.description ?? '').toLowerCase().includes(q) ||
        card.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [cards, selectedChannelId, searchQuery]);

  const channelLookup = useMemo(() => {
    const map = new Map<string, string>();
    for (const ch of channels) {
      map.set(ch.id, ch.title);
    }
    return map;
  }, [channels]);

  const handleStageTransition = async (
    card: PipelineBoardCardView,
    targetStatus: VideoPipelineStatus,
  ) => {
    if (card.status === targetStatus) return;
    setErrorBanner(null);

    if (targetStatus === VideoPipelineStatus.PUBLISHED && !card.youtubeVideoId) {
      setErrorBanner(
        `Cannot move "${card.title}" directly to Published before uploading to YouTube.`,
      );
      return;
    }

    const previousStatus = card.status;
    setCards((prev) =>
      prev.map((item) =>
        item.id === card.id ? { ...item, status: targetStatus } : item,
      ),
    );

    if (onMoveCardStage) {
      try {
        const updated = await onMoveCardStage(card.id, targetStatus);
        if (updated) {
          setCards((prev) =>
            prev.map((item) => (item.id === card.id ? updated : item)),
          );
        }
      } catch (err) {
        setCards((prev) =>
          prev.map((item) =>
            item.id === card.id ? { ...item, status: previousStatus } : item,
          ),
        );
        setErrorBanner(
          err instanceof Error ? err.message : 'Failed to transition video stage.',
        );
      }
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = draftTitle.trim();
    if (!cleanTitle) return;

    const targetChannel =
      selectedChannelId !== 'ALL' ? selectedChannelId : draftChannelId;

    setIsSubmitting(true);
    setErrorBanner(null);
    try {
      const created = onCreateCard
        ? await onCreateCard({
            channelId: targetChannel,
            title: cleanTitle,
            description: draftDescription.trim() || undefined,
            status: draftStage,
          })
        : undefined;

      const fallbackCard: PipelineBoardCardView = created ?? {
        id: `vid-kanban-${Date.now()}`,
        channelId: targetChannel,
        channelTitle: channelLookup.get(targetChannel),
        title: cleanTitle,
        description: draftDescription.trim() || undefined,
        status: draftStage,
        privacyStatus: PrivacyStatus.PRIVATE,
        tags: [],
      };

      setCards((prev) => [fallbackCard, ...prev]);
      setDraftTitle('');
      setDraftDescription('');
      setShowNewForm(false);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-studio-base text-studio-text-primary antialiased">
      <TopNav />

      <main id="main-content" tabIndex={-1} className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center space-x-2 text-xs font-mono uppercase tracking-wider text-studio-accent-cyan">
              <Columns3 className="w-4 h-4" />
              <span>Multi-Stage Production Workflow</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">
              Content Pipeline Kanban Board
            </h1>
            <p className="text-sm text-studio-text-secondary">
              Track every video from Idea and AI Scripting through SEO Review, Scheduled Release, and Publishing.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Link
              to="/ideas"
              className="inline-flex items-center space-x-1.5 px-3 py-2 rounded-lg bg-studio-surface-2 hover:bg-studio-surface-1 border border-studio-border-medium text-xs font-semibold text-studio-accent-amber transition-colors"
            >
              <Lightbulb className="w-3.5 h-3.5" />
              <span>Idea Inbox</span>
            </Link>
            <Link
              to="/scripts"
              className="inline-flex items-center space-x-1.5 px-3 py-2 rounded-lg bg-studio-surface-2 hover:bg-studio-surface-1 border border-studio-border-medium text-xs font-semibold text-studio-accent-cyan transition-colors"
            >
              <FileEdit className="w-3.5 h-3.5" />
              <span>Scripts</span>
            </Link>
            <Link
              to="/assets"
              className="inline-flex items-center space-x-1.5 px-3 py-2 rounded-lg bg-studio-surface-2 hover:bg-studio-surface-1 border border-studio-border-medium text-xs font-semibold text-studio-accent-cyan transition-colors"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>Assets</span>
            </Link>
            <Link
              to="/upload"
              className="inline-flex items-center space-x-1.5 px-3 py-2 rounded-lg bg-studio-surface-2 hover:bg-studio-surface-1 border border-studio-border-medium text-xs font-semibold text-studio-accent-red transition-colors"
            >
              <UploadCloud className="w-3.5 h-3.5" />
              <span>Upload</span>
            </Link>
            <Link
              to="/calendar"
              className="inline-flex items-center space-x-1.5 px-3 py-2 rounded-lg bg-studio-surface-2 hover:bg-studio-surface-1 border border-studio-border-medium text-xs font-semibold text-studio-accent-emerald transition-colors"
            >
              <CalendarDays className="w-3.5 h-3.5" />
              <span>Calendar</span>
            </Link>
            <Link
              to="/comments"
              className="inline-flex items-center space-x-1.5 px-3 py-2 rounded-lg bg-studio-surface-2 hover:bg-studio-surface-1 border border-studio-border-medium text-xs font-semibold text-studio-accent-cyan transition-colors"
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span>Comments</span>
            </Link>
            <Link
              to="/analytics"
              className="inline-flex items-center space-x-1.5 px-3 py-2 rounded-lg bg-studio-surface-2 hover:bg-studio-surface-1 border border-studio-border-medium text-xs font-semibold text-studio-accent-emerald transition-colors"
            >
              <BarChart3 className="w-3.5 h-3.5" />
              <span>Analytics</span>
            </Link>
            <Link
              to="/ab-tests"
              className="inline-flex items-center space-x-1.5 px-3 py-2 rounded-lg bg-studio-surface-2 hover:bg-studio-surface-1 border border-studio-border-medium text-xs font-semibold text-studio-accent-amber transition-colors"
            >
              <FlaskConical className="w-3.5 h-3.5" />
              <span>A/B Tests</span>
            </Link>
            <Link
              to="/competitors"
              className="inline-flex items-center space-x-1.5 px-3 py-2 rounded-lg bg-studio-surface-2 hover:bg-studio-surface-1 border border-studio-border-medium text-xs font-semibold text-studio-accent-cyan transition-colors"
            >
              <Radar className="w-3.5 h-3.5" />
              <span>Competitors</span>
            </Link>
            <div className="relative w-64">
              <Search className="w-4 h-4 text-studio-text-muted absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search cards or tags..."
                aria-label="Search pipeline cards"
                className="w-full pl-9 pr-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary placeholder:text-studio-text-muted focus:outline-none focus:border-studio-accent-cyan"
              />
            </div>

            <button
              type="button"
              onClick={() => setShowNewForm((prev) => !prev)}
              className="inline-flex items-center space-x-2 px-4 py-2 rounded-lg bg-studio-accent-red hover:bg-studio-accent-red-hover text-white text-sm font-semibold shadow-glow-red transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>New Video Card</span>
            </button>
          </div>
        </div>

        {errorBanner && (
          <div
            role="alert"
            className="p-3.5 rounded-xl bg-studio-accent-red/10 border border-studio-border-accent text-xs text-studio-accent-red font-medium"
          >
            {errorBanner}
          </div>
        )}

        {showNewForm && (
          <form
            onSubmit={(e) => void handleCreateSubmit(e)}
            aria-label="Create Pipeline Card Form"
            className="glass-panel rounded-xl p-5 grid grid-cols-1 md:grid-cols-12 gap-4 items-end"
          >
            <div className="md:col-span-4 space-y-1">
              <label
                htmlFor="pipeline-new-title"
                className="block text-xs font-medium text-studio-text-secondary"
              >
                Video Title
              </label>
              <input
                id="pipeline-new-title"
                type="text"
                required
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                placeholder="Enter video concept title..."
                className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary"
              />
            </div>

            <div className="md:col-span-3 space-y-1">
              <label
                htmlFor="pipeline-new-channel"
                className="block text-xs font-medium text-studio-text-secondary"
              >
                Target Channel
              </label>
              <select
                id="pipeline-new-channel"
                value={selectedChannelId !== 'ALL' ? selectedChannelId : draftChannelId}
                disabled={selectedChannelId !== 'ALL'}
                onChange={(e) => setDraftChannelId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary disabled:opacity-60"
              >
                {channels.map((ch) => (
                  <option key={ch.id} value={ch.id}>
                    {ch.title}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-3 space-y-1">
              <label
                htmlFor="pipeline-new-stage"
                className="block text-xs font-medium text-studio-text-secondary"
              >
                Initial Stage
              </label>
              <select
                id="pipeline-new-stage"
                value={draftStage}
                onChange={(e) =>
                  setDraftStage(e.target.value as VideoPipelineStatus)
                }
                className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary"
              >
                {PIPELINE_KANBAN_COLUMNS.filter(
                  (col) => col.status !== VideoPipelineStatus.PUBLISHED,
                ).map((col) => (
                  <option key={col.status} value={col.status}>
                    {col.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-2 flex items-center space-x-2">
              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full px-4 py-2 rounded-lg bg-studio-accent-emerald text-studio-base text-sm font-semibold hover:opacity-90 disabled:opacity-60"
              >
                {isSubmitting ? 'Adding...' : 'Add Card'}
              </button>
            </div>
          </form>
        )}

        {/* Horizontal Kanban Board */}
        <section
          aria-label="Pipeline Kanban Columns"
          className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4"
        >
          {PIPELINE_KANBAN_COLUMNS.map(({ status, label, accentClass }) => {
            const colCards = visibleCards.filter((c) => c.status === status);
            const isOver = dragOverStage === status;

            return (
              <div
                key={status}
                aria-label={`${label} Column`}
                data-stage={status}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOverStage(status);
                }}
                onDragLeave={() => setDragOverStage(null)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOverStage(null);
                  const droppedId =
                    e.dataTransfer?.getData('text/plain') || draggedCardId;
                  setDraggedCardId(null);
                  if (!droppedId) return;
                  const targetCard = cards.find((c) => c.id === droppedId);
                  if (targetCard) {
                    void handleStageTransition(targetCard, status);
                  }
                }}
                className={`glass-panel rounded-xl border-t-2 ${accentClass} p-3.5 space-y-3 min-h-[240px] transition-colors ${
                  isOver ? 'ring-2 ring-studio-accent-cyan bg-studio-surface-2/80' : ''
                }`}
              >
                <div className="flex items-center justify-between pb-2 border-b border-studio-border-subtle">
                  <h2 className="text-xs font-bold uppercase tracking-wider text-studio-text-primary">
                    {label}
                  </h2>
                  <span className="px-2 py-0.5 rounded-full bg-studio-surface-2 text-[11px] font-mono text-studio-text-secondary">
                    {colCards.length}
                  </span>
                </div>

                {colCards.length === 0 ? (
                  <div className="py-8 text-center text-[11px] text-studio-text-muted border border-dashed border-studio-border-subtle rounded-lg">
                    Drop card here
                  </div>
                ) : (
                  <ul className="space-y-2.5">
                    {colCards.map((card) => {
                      const nextStage = NEXT_STAGE_MAP[card.status];
                      const resolvedChannelTitle =
                        card.channelTitle ?? channelLookup.get(card.channelId) ?? card.channelId;

                      return (
                        <li
                          key={card.id}
                          draggable
                          onDragStart={(e) => {
                            setDraggedCardId(card.id);
                            e.dataTransfer?.setData('text/plain', card.id);
                          }}
                          onDragEnd={() => {
                            setDraggedCardId(null);
                            setDragOverStage(null);
                          }}
                          className="p-3 rounded-lg bg-studio-surface-2/90 border border-studio-border-subtle hover:border-studio-border-medium space-y-2 transition-colors"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-start space-x-1.5 min-w-0">
                              <GripVertical className="w-3.5 h-3.5 text-studio-text-muted shrink-0 mt-0.5 cursor-grab" />
                              <span className="text-xs font-semibold text-studio-text-primary leading-snug">
                                {card.title}
                              </span>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
                            <span className="px-1.5 py-0.5 rounded bg-studio-surface-1 text-studio-accent-cyan border border-studio-border-subtle">
                              {resolvedChannelTitle}
                            </span>
                            <span className="px-1.5 py-0.5 rounded bg-studio-surface-1 text-studio-text-muted uppercase">
                              {card.privacyStatus}
                            </span>
                            {card.tags.slice(0, 2).map((tag) => (
                              <span
                                key={tag}
                                className="inline-flex items-center space-x-0.5 px-1.5 py-0.5 rounded bg-studio-surface-1 text-studio-text-secondary"
                              >
                                <Tag className="w-2.5 h-2.5" />
                                <span>{tag}</span>
                              </span>
                            ))}
                          </div>

                          {card.scheduledPublishTime && (
                            <div className="flex items-center space-x-1 text-[10px] font-mono text-studio-accent-emerald">
                              <CalendarClock className="w-3 h-3" />
                              <span>
                                {new Date(card.scheduledPublishTime)
                                  .toISOString()
                                  .slice(0, 16)
                                  .replace('T', ' ')}{' '}
                                UTC
                              </span>
                            </div>
                          )}

                          <div className="pt-1 flex items-center justify-between gap-2 border-t border-studio-border-subtle">
                            <select
                              aria-label={`Stage for ${card.title}`}
                              value={card.status}
                              onChange={(e) =>
                                void handleStageTransition(
                                  card,
                                  e.target.value as VideoPipelineStatus,
                                )
                              }
                              className="px-1.5 py-1 rounded bg-studio-surface-1 border border-studio-border-subtle text-[10px] font-mono text-studio-text-secondary"
                            >
                              {PIPELINE_KANBAN_COLUMNS.map((opt) => (
                                <option key={opt.status} value={opt.status}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>

                            {nextStage && (
                              <button
                                type="button"
                                onClick={() => void handleStageTransition(card, nextStage)}
                                aria-label={`Advance ${card.title}`}
                                className="inline-flex items-center space-x-1 px-2 py-1 rounded bg-studio-accent-cyan/10 hover:bg-studio-accent-cyan/20 text-[10px] font-semibold text-studio-accent-cyan transition-colors"
                              >
                                <Sparkles className="w-2.5 h-2.5" />
                                <span>Next</span>
                                <ArrowRight className="w-2.5 h-2.5" />
                              </button>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            );
          })}
        </section>
      </main>
    </div>
  );
};
