import React, { useMemo, useState } from 'react';
import {
  CommentCategory,
  ModerationStatus,
  type ModerateCommentInput,
  type SaveCommentReplyInput,
} from '@yt-studio/shared';
import {
  CheckCircle2,
  MessageSquare,
  Search,
  Send,
  ShieldAlert,
  Sparkles,
  ThumbsUp,
  XCircle,
} from 'lucide-react';
import { TopNav } from '../components/layout/TopNav';
import { useChannelStore } from '../stores/channel.store';

export interface CommentInboxItemView {
  id: string;
  channelId: string;
  channelTitle?: string;
  videoId?: string;
  videoTitle?: string;
  youtubeCommentId: string;
  authorDisplayName: string;
  text: string;
  likeCount: number;
  category: CommentCategory;
  sentimentScore: number;
  moderationStatus: ModerationStatus;
  publishedAt: string;
  draftReplyText?: string;
  publishedToYouTube?: boolean;
}

export const DEFAULT_DEMO_COMMENTS: readonly CommentInboxItemView[] = [
  {
    id: 'cmt-1',
    channelId: 'ch-demo-1',
    channelTitle: 'Creator Lab Main',
    videoId: 'vid-kanban-2',
    videoTitle: 'YouTube Quota Circuit Breaker Architecture',
    youtubeCommentId: 'yt_cmt_101',
    authorDisplayName: '@alex_dev',
    text: 'Can you share how the Lua script avoids blocking resumable video uploads when general search quota hits 85%?',
    likeCount: 48,
    category: CommentCategory.QUESTION,
    sentimentScore: 0.72,
    moderationStatus: ModerationStatus.PENDING_APPROVAL,
    publishedAt: '2026-12-07T18:10:00.000Z',
  },
  {
    id: 'cmt-2',
    channelId: 'ch-demo-1',
    channelTitle: 'Creator Lab Main',
    videoId: 'vid-kanban-1',
    videoTitle: 'Resumable Chunked Upload Guide 2026',
    youtubeCommentId: 'yt_cmt_102',
    authorDisplayName: '@cloud_architect',
    text: 'Best breakdown of Content-Range 308 resume handling I have seen all year!',
    likeCount: 112,
    category: CommentCategory.PRAISE,
    sentimentScore: 0.94,
    moderationStatus: ModerationStatus.APPROVED,
    draftReplyText: 'Thanks! Glad the 308 chunk-offset walkthrough helped your upload pipeline.',
    publishedToYouTube: false,
    publishedAt: '2026-12-07T16:40:00.000Z',
  },
  {
    id: 'cmt-3',
    channelId: 'ch-demo-2',
    channelTitle: 'Creator Lab Shorts',
    videoId: 'vid-kanban-3',
    videoTitle: '60s n8n HMAC Webhook Signing Tip',
    youtubeCommentId: 'yt_cmt_103',
    authorDisplayName: '@sec_ops_sam',
    text: 'Would love a follow-up short showing dead-letter replay inside n8n workflows!',
    likeCount: 29,
    category: CommentCategory.IDEA,
    sentimentScore: 0.81,
    moderationStatus: ModerationStatus.PENDING_APPROVAL,
    publishedAt: '2026-12-07T15:05:00.000Z',
  },
  {
    id: 'cmt-4',
    channelId: 'ch-demo-1',
    channelTitle: 'Creator Lab Main',
    videoId: 'vid-kanban-2',
    videoTitle: 'YouTube Quota Circuit Breaker Architecture',
    youtubeCommentId: 'yt_cmt_104',
    authorDisplayName: '@free_crypto_bot',
    text: 'CLAIM FREE TOKENS AT SPAM-LINK-DOT-XYZ NOW!!!',
    likeCount: 0,
    category: CommentCategory.SPAM,
    sentimentScore: -0.95,
    moderationStatus: ModerationStatus.PENDING_APPROVAL,
    publishedAt: '2026-12-07T14:00:00.000Z',
  },
];

const STATUS_FILTERS: readonly ('ALL' | ModerationStatus)[] = [
  'ALL',
  ModerationStatus.PENDING_APPROVAL,
  ModerationStatus.APPROVED,
  ModerationStatus.REPLIED,
  ModerationStatus.REJECTED,
];

const CATEGORY_FILTERS: readonly ('ALL' | CommentCategory)[] = [
  'ALL',
  CommentCategory.QUESTION,
  CommentCategory.IDEA,
  CommentCategory.PRAISE,
  CommentCategory.CRITIQUE,
  CommentCategory.SPAM,
  CommentCategory.ABUSE,
];

export interface CommentsInboxPageProps {
  initialComments?: readonly CommentInboxItemView[];
  onModerateComment?: (
    commentId: string,
    input: ModerateCommentInput,
  ) => Promise<void> | void;
  onSaveOrPublishReply?: (
    commentId: string,
    input: SaveCommentReplyInput,
  ) => Promise<void> | void;
  onAiDraftReply?: (comment: CommentInboxItemView) => Promise<string> | string;
}

export const CommentsInboxPage: React.FC<CommentsInboxPageProps> = ({
  initialComments = DEFAULT_DEMO_COMMENTS,
  onModerateComment,
  onSaveOrPublishReply,
  onAiDraftReply,
}) => {
  const { selectedChannelId } = useChannelStore();
  const [comments, setComments] = useState<CommentInboxItemView[]>([...initialComments]);
  const [statusFilter, setStatusFilter] = useState<'ALL' | ModerationStatus>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | CommentCategory>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCommentId, setSelectedCommentId] = useState<string>(
    initialComments[0]?.id ?? '',
  );
  const [replyTextByComment, setReplyTextByComment] = useState<Record<string, string>>({});
  const [isBusy, setIsBusy] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const channelComments = useMemo(() => {
    if (!selectedChannelId || selectedChannelId === 'ALL') return comments;
    return comments.filter((c) => c.channelId === selectedChannelId);
  }, [comments, selectedChannelId]);

  const visibleComments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return channelComments.filter((item) => {
      if (statusFilter !== 'ALL' && item.moderationStatus !== statusFilter) return false;
      if (categoryFilter !== 'ALL' && item.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        item.text.toLowerCase().includes(q) ||
        item.authorDisplayName.toLowerCase().includes(q) ||
        (item.videoTitle ?? '').toLowerCase().includes(q)
      );
    });
  }, [channelComments, statusFilter, categoryFilter, searchQuery]);

  const activeComment = useMemo(
    () =>
      visibleComments.find((c) => c.id === selectedCommentId) ??
      visibleComments[0] ??
      null,
    [visibleComments, selectedCommentId],
  );

  const activeReplyDraft = activeComment
    ? (replyTextByComment[activeComment.id] ?? activeComment.draftReplyText ?? '')
    : '';

  const summary = useMemo(() => {
    let pending = 0;
    let approved = 0;
    let replied = 0;
    let flagged = 0;

    for (const c of channelComments) {
      if (c.moderationStatus === ModerationStatus.PENDING_APPROVAL) pending += 1;
      if (c.moderationStatus === ModerationStatus.APPROVED) approved += 1;
      if (c.moderationStatus === ModerationStatus.REPLIED) replied += 1;
      if (c.category === CommentCategory.SPAM || c.category === CommentCategory.ABUSE) {
        flagged += 1;
      }
    }

    return {
      total: channelComments.length,
      pending,
      approved,
      replied,
      flagged,
    };
  }, [channelComments]);

  const handleModerate = async (
    comment: CommentInboxItemView,
    decision: 'APPROVE' | 'REJECT',
  ) => {
    setErrorBanner(null);
    setStatusMessage(null);
    setIsBusy(true);
    try {
      await onModerateComment?.(comment.id, { decision });
      const nextStatus =
        decision === 'APPROVE'
          ? ModerationStatus.APPROVED
          : ModerationStatus.REJECTED;
      setComments((prev) =>
        prev.map((item) =>
          item.id === comment.id ? { ...item, moderationStatus: nextStatus } : item,
        ),
      );
      setStatusMessage(
        `${decision === 'APPROVE' ? 'Approved' : 'Rejected'} comment from ${comment.authorDisplayName}.`,
      );
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Moderation decision failed',
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handleAiDraft = async (comment: CommentInboxItemView) => {
    setErrorBanner(null);
    setStatusMessage(null);
    setIsBusy(true);
    try {
      const drafted = onAiDraftReply
        ? await onAiDraftReply(comment)
        : `Thanks ${comment.authorDisplayName}! Appreciate you watching ${comment.videoTitle ?? 'our video'} — we cover that exact setup in the architecture docs.`;
      setReplyTextByComment((prev) => ({
        ...prev,
        [comment.id]: drafted.slice(0, 500),
      }));
      setStatusMessage(`Generated AI reply draft for ${comment.authorDisplayName}.`);
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Failed to generate AI reply draft',
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handleSaveOrPublishReply = async (publishNow: boolean) => {
    if (!activeComment) return;
    setErrorBanner(null);
    setStatusMessage(null);

    if (activeComment.moderationStatus === ModerationStatus.REJECTED) {
      setErrorBanner('Cannot reply to a rejected comment.');
      return;
    }

    const trimmed = activeReplyDraft.trim();
    if (!trimmed) {
      setErrorBanner('Reply text cannot be empty.');
      return;
    }
    if (trimmed.length > 500) {
      setErrorBanner('Reply cannot exceed 500 characters.');
      return;
    }

    setIsBusy(true);
    try {
      await onSaveOrPublishReply?.(activeComment.id, {
        replyText: trimmed,
        publishNow,
        generatedByAgent: 'human',
      });
      setComments((prev) =>
        prev.map((item) =>
          item.id === activeComment.id
            ? {
                ...item,
                draftReplyText: trimmed,
                publishedToYouTube: publishNow,
                moderationStatus: publishNow
                  ? ModerationStatus.REPLIED
                  : ModerationStatus.APPROVED,
              }
            : item,
        ),
      );
      setStatusMessage(
        publishNow
          ? `Published reply to ${activeComment.authorDisplayName}.`
          : `Saved approved reply draft for ${activeComment.authorDisplayName}.`,
      );
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Failed to submit comment reply',
      );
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
            <MessageSquare className="w-4 h-4" />
            <span>Community Triage &amp; HITL Moderation</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">
            Comment Inbox &amp; Moderation Queue
          </h1>
          <p className="text-sm text-studio-text-secondary">
            Review categorized YouTube comments, approve or reject spam/abuse flags, generate brand-voice AI replies, and publish responses safely.
          </p>
        </div>

        <section
          aria-label="Comment Inbox Summary"
          className="grid grid-cols-2 lg:grid-cols-5 gap-4"
        >
          <div className="glass-panel rounded-xl p-4 space-y-1">
            <span className="text-xs font-mono uppercase text-studio-text-muted">
              Total Comments
            </span>
            <p className="text-2xl font-bold">{summary.total.toLocaleString('en-US')}</p>
          </div>
          <div className="glass-panel rounded-xl p-4 space-y-1">
            <span className="text-xs font-mono uppercase text-studio-text-muted">
              Pending Review
            </span>
            <p className="text-2xl font-bold text-studio-accent-amber">
              {summary.pending.toLocaleString('en-US')}
            </p>
          </div>
          <div className="glass-panel rounded-xl p-4 space-y-1">
            <span className="text-xs font-mono uppercase text-studio-text-muted">
              Approved
            </span>
            <p className="text-2xl font-bold text-studio-accent-cyan">
              {summary.approved.toLocaleString('en-US')}
            </p>
          </div>
          <div className="glass-panel rounded-xl p-4 space-y-1">
            <span className="text-xs font-mono uppercase text-studio-text-muted">
              Replied
            </span>
            <p className="text-2xl font-bold text-studio-accent-emerald">
              {summary.replied.toLocaleString('en-US')}
            </p>
          </div>
          <div className="glass-panel rounded-xl p-4 space-y-1">
            <span className="text-xs font-mono uppercase text-studio-text-muted">
              Flagged Spam / Abuse
            </span>
            <p className="text-2xl font-bold text-studio-accent-red">
              {summary.flagged.toLocaleString('en-US')}
            </p>
          </div>
        </section>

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

        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div
            className="flex flex-wrap items-center gap-2"
            role="tablist"
            aria-label="Moderation status filter"
          >
            {STATUS_FILTERS.map((st) => (
              <button
                key={st}
                type="button"
                role="tab"
                aria-selected={statusFilter === st}
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                  statusFilter === st
                    ? 'bg-studio-accent-cyan/15 text-studio-accent-cyan border-studio-accent-cyan/50'
                    : 'bg-studio-surface-2 text-studio-text-secondary border-studio-border-subtle hover:text-studio-text-primary'
                }`}
              >
                {st}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <select
              aria-label="Filter comment category"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value as 'ALL' | CommentCategory)}
              className="px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-xs text-studio-text-primary"
            >
              {CATEGORY_FILTERS.map((cat) => (
                <option key={cat} value={cat}>
                  Category: {cat}
                </option>
              ))}
            </select>

            <div className="relative w-64">
              <Search className="w-4 h-4 text-studio-text-muted absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search author, text, video..."
                aria-label="Search comments"
                className="w-full pl-9 pr-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary placeholder:text-studio-text-muted focus:outline-none focus:border-studio-accent-cyan"
              />
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Comment Queue List */}
          <div className="lg:col-span-7 space-y-3">
            {visibleComments.length === 0 ? (
              <div className="glass-panel rounded-xl p-8 text-center text-sm text-studio-text-secondary">
                No comments match your current moderation filter.
              </div>
            ) : (
              visibleComments.map((comment) => {
                const isSelected = activeComment?.id === comment.id;
                const isFlagged =
                  comment.category === CommentCategory.SPAM ||
                  comment.category === CommentCategory.ABUSE;

                return (
                  <article
                    key={comment.id}
                    aria-label={`Comment from ${comment.authorDisplayName}`}
                    onClick={() => setSelectedCommentId(comment.id)}
                    className={`glass-panel rounded-xl p-4 space-y-3 cursor-pointer border transition-colors ${
                      isSelected
                        ? 'border-studio-accent-cyan bg-studio-accent-cyan/5'
                        : 'border-studio-border-subtle hover:border-studio-border-medium'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center space-x-2">
                        <span className="text-sm font-semibold text-studio-text-primary">
                          {comment.authorDisplayName}
                        </span>
                        <span
                          className={`text-[10px] font-mono uppercase px-2 py-0.5 rounded ${
                            isFlagged
                              ? 'bg-studio-accent-red/15 text-studio-accent-red'
                              : 'bg-studio-surface-2 text-studio-accent-amber'
                          }`}
                        >
                          {comment.category}
                        </span>
                        <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-studio-surface-2 text-studio-accent-cyan">
                          {comment.moderationStatus}
                        </span>
                      </div>

                      <span className="text-xs font-mono text-studio-text-muted inline-flex items-center space-x-1">
                        <ThumbsUp className="w-3 h-3" />
                        <span>{comment.likeCount.toLocaleString('en-US')}</span>
                      </span>
                    </div>

                    <p className="text-sm text-studio-text-primary leading-relaxed">
                      {comment.text}
                    </p>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-studio-text-muted">
                      <span>{comment.videoTitle ?? comment.videoId ?? 'Channel thread'}</span>
                      <span className="font-mono">
                        Sentiment: {comment.sentimentScore >= 0 ? '+' : ''}
                        {comment.sentimentScore.toFixed(2)}
                      </span>
                    </div>
                  </article>
                );
              })
            )}
          </div>

          {/* Moderation & Reply Inspector */}
          <aside
            aria-label="Moderation Decision Inspector"
            className="lg:col-span-5 glass-panel rounded-xl p-5 space-y-5 border border-studio-border-medium"
          >
            {activeComment ? (
              <>
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-mono uppercase text-studio-accent-cyan">
                      Selected Thread
                    </span>
                    <span className="text-xs font-mono text-studio-text-muted">
                      {activeComment.moderationStatus}
                    </span>
                  </div>
                  <h2 className="text-base font-semibold">
                    {activeComment.authorDisplayName}
                  </h2>
                  <p className="text-xs text-studio-text-secondary">
                    {activeComment.videoTitle}
                  </p>
                </div>

                <div className="p-3 rounded-lg bg-studio-surface-2 border border-studio-border-subtle text-sm text-studio-text-primary">
                  {activeComment.text}
                </div>

                {(activeComment.category === CommentCategory.SPAM ||
                  activeComment.category === CommentCategory.ABUSE) && (
                  <div className="flex items-center space-x-2 p-2.5 rounded-lg bg-studio-accent-red/10 border border-studio-border-accent text-xs text-studio-accent-red">
                    <ShieldAlert className="w-4 h-4 shrink-0" />
                    <span>Flagged as potential {activeComment.category} by classifier.</span>
                  </div>
                )}

                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleModerate(activeComment, 'APPROVE')}
                    className="flex-1 inline-flex items-center justify-center space-x-1.5 px-3 py-2 rounded-lg bg-studio-accent-emerald/15 hover:bg-studio-accent-emerald/25 border border-studio-accent-emerald/40 text-xs font-semibold text-studio-accent-emerald"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Approve Comment</span>
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleModerate(activeComment, 'REJECT')}
                    className="flex-1 inline-flex items-center justify-center space-x-1.5 px-3 py-2 rounded-lg bg-studio-accent-red/15 hover:bg-studio-accent-red/25 border border-studio-border-accent text-xs font-semibold text-studio-accent-red"
                  >
                    <XCircle className="w-4 h-4" />
                    <span>Reject / Hide</span>
                  </button>
                </div>

                <div className="pt-3 border-t border-studio-border-subtle space-y-3">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-studio-text-secondary">
                      Creator Reply (max 500 chars)
                    </label>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleAiDraft(activeComment)}
                      className="inline-flex items-center space-x-1 px-2.5 py-1 rounded-lg bg-studio-accent-cyan/15 text-xs font-semibold text-studio-accent-cyan hover:opacity-90"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>AI Draft Reply</span>
                    </button>
                  </div>

                  <textarea
                    rows={4}
                    aria-label="Comment reply text"
                    value={activeReplyDraft}
                    onChange={(e) =>
                      setReplyTextByComment((prev) => ({
                        ...prev,
                        [activeComment.id]: e.target.value,
                      }))
                    }
                    placeholder="Write or generate a creator reply..."
                    className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary focus:outline-none focus:border-studio-accent-cyan"
                  />

                  <div className="flex items-center justify-between text-xs font-mono text-studio-text-muted">
                    <span>
                      {activeReplyDraft.trim().length.toLocaleString('en-US')}/500
                    </span>
                    {activeComment.publishedToYouTube && (
                      <span className="text-studio-accent-emerald">
                        Published to YouTube
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleSaveOrPublishReply(false)}
                      className="flex-1 px-3 py-2 rounded-lg bg-studio-surface-2 hover:bg-studio-surface-1 border border-studio-border-medium text-xs font-semibold text-studio-text-primary"
                    >
                      Save Reply Draft
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleSaveOrPublishReply(true)}
                      className="flex-1 inline-flex items-center justify-center space-x-1.5 px-3 py-2 rounded-lg bg-studio-accent-cyan text-studio-bg-primary text-xs font-semibold hover:opacity-90"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>Publish Reply</span>
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <p className="text-xs text-studio-text-secondary">
                Select a comment from the queue to moderate or draft a reply.
              </p>
            )}
          </aside>
        </div>
      </main>
    </div>
  );
};
