import React, { useMemo, useState } from 'react';
import { PrivacyStatus, VideoPipelineStatus } from '@yt-studio/shared';
import {
  AlertTriangle,
  CalendarClock,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock,
  GripVertical,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { TopNav } from '../components/layout/TopNav';
import { useChannelStore } from '../stores/channel.store';

export interface CalendarVideoItem {
  id: string;
  channelId: string;
  channelTitle?: string;
  title: string;
  status: VideoPipelineStatus;
  privacyStatus: PrivacyStatus;
  /** ISO UTC timestamp if scheduled or published; undefined when unscheduled */
  scheduledPublishTime?: string;
  youtubeVideoId?: string;
  tags?: string[];
}

export const DEFAULT_CALENDAR_ANCHOR_DATE = '2027-01-11'; // Monday

export const DEFAULT_DEMO_CALENDAR_VIDEOS: readonly CalendarVideoItem[] = [
  {
    id: 'vid-cal-1',
    channelId: 'ch-demo-1',
    channelTitle: 'Creator Lab Main',
    title: 'YouTube Quota Circuit Breaker Architecture',
    status: VideoPipelineStatus.SCHEDULED,
    privacyStatus: PrivacyStatus.PRIVATE,
    scheduledPublishTime: '2027-01-12T16:00:00.000Z',
    tags: ['architecture', 'redis'],
  },
  {
    id: 'vid-cal-2',
    channelId: 'ch-demo-1',
    channelTitle: 'Creator Lab Main',
    title: 'Resumable Chunked Upload Guide 2026',
    status: VideoPipelineStatus.SCHEDULED,
    privacyStatus: PrivacyStatus.PRIVATE,
    scheduledPublishTime: '2027-01-14T16:00:00.000Z',
    tags: ['uploads', 'youtube api'],
  },
  {
    id: 'vid-cal-3',
    channelId: 'ch-demo-2',
    channelTitle: 'Creator Lab Shorts',
    title: '60s n8n HMAC Webhook Signing Tip',
    status: VideoPipelineStatus.SCHEDULED,
    privacyStatus: PrivacyStatus.PRIVATE,
    scheduledPublishTime: '2027-01-15T18:30:00.000Z',
    tags: ['shorts', 'n8n'],
  },
  {
    id: 'vid-cal-4',
    channelId: 'ch-demo-1',
    channelTitle: 'Creator Lab Main',
    title: 'Multi-Tenant RBAC Guardrail Breakdown',
    status: VideoPipelineStatus.PUBLISHED,
    privacyStatus: PrivacyStatus.PUBLIC,
    scheduledPublishTime: '2027-01-11T15:00:00.000Z',
    youtubeVideoId: 'yt_pub_rbac',
    tags: ['security', 'published'],
  },
  {
    id: 'vid-cal-5',
    channelId: 'ch-demo-1',
    channelTitle: 'Creator Lab Main',
    title: 'Prompt Registry Versioning Playbook',
    status: VideoPipelineStatus.SEO_REVIEW,
    privacyStatus: PrivacyStatus.PRIVATE,
    tags: ['ai', 'prompts'],
  },
];

function addDaysUtc(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y ?? 2027, (m ?? 1) - 1, (d ?? 1) + days));
  return dt.toISOString().slice(0, 10);
}

function formatDayHeading(isoDate: string): { weekday: string; label: string } {
  const dt = new Date(`${isoDate}T12:00:00.000Z`);
  const weekday = dt.toLocaleDateString('en-US', {
    weekday: 'short',
    timeZone: 'UTC',
  });
  const label = dt.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
  return { weekday, label };
}

function extractTimePart(isoTimestamp?: string): string {
  if (!isoTimestamp || isoTimestamp.length < 16) return '16:00';
  return isoTimestamp.slice(11, 16);
}

export interface CalendarPageProps {
  initialVideos?: readonly CalendarVideoItem[];
  initialAnchorDate?: string;
  nowProvider?: () => Date;
  onRescheduleVideo?: (
    videoId: string,
    scheduledPublishTime: string,
  ) => Promise<void> | void;
  onCancelSchedule?: (videoId: string) => Promise<void> | void;
  onSuggestAiSlots?: (
    unscheduledVideoIds: string[],
  ) =>
    | Promise<Array<{ videoId: string; scheduledPublishTime: string }>>
    | Array<{ videoId: string; scheduledPublishTime: string }>;
}

export const CalendarPage: React.FC<CalendarPageProps> = ({
  initialVideos = DEFAULT_DEMO_CALENDAR_VIDEOS,
  initialAnchorDate = DEFAULT_CALENDAR_ANCHOR_DATE,
  nowProvider = () => new Date(),
  onRescheduleVideo,
  onCancelSchedule,
  onSuggestAiSlots,
}) => {
  const { selectedChannelId } = useChannelStore();
  const [videos, setVideos] = useState<CalendarVideoItem[]>([...initialVideos]);
  const [anchorDate, setAnchorDate] = useState<string>(initialAnchorDate);
  const [spanDays, setSpanDays] = useState<7 | 14>(7);
  const [draggingVideoId, setDraggingVideoId] = useState<string | null>(null);
  const [dragOverDate, setDragOverDate] = useState<string | null>(null);
  const [quickAssignDateByVideo, setQuickAssignDateByVideo] = useState<
    Record<string, string>
  >({});
  const [quickAssignTimeByVideo, setQuickAssignTimeByVideo] = useState<
    Record<string, string>
  >({});
  const [isBusy, setIsBusy] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const calendarDays = useMemo(() => {
    const days: string[] = [];
    for (let i = 0; i < spanDays; i += 1) {
      days.push(addDaysUtc(anchorDate, i));
    }
    return days;
  }, [anchorDate, spanDays]);

  const channelVideos = useMemo(() => {
    if (!selectedChannelId || selectedChannelId === 'ALL') return videos;
    return videos.filter((v) => v.channelId === selectedChannelId);
  }, [videos, selectedChannelId]);

  const unscheduledVideos = useMemo(
    () =>
      channelVideos.filter(
        (v) =>
          !v.scheduledPublishTime &&
          v.status !== VideoPipelineStatus.PUBLISHED,
      ),
    [channelVideos],
  );

  const scheduledByDay = useMemo(() => {
    const map = new Map<string, CalendarVideoItem[]>();
    for (const day of calendarDays) {
      map.set(day, []);
    }

    for (const v of channelVideos) {
      if (!v.scheduledPublishTime) continue;
      const dayKey = v.scheduledPublishTime.slice(0, 10);
      const bucket = map.get(dayKey);
      if (bucket) {
        bucket.push(v);
      }
    }

    for (const [, list] of map) {
      list.sort((a, b) =>
        (a.scheduledPublishTime ?? '').localeCompare(b.scheduledPublishTime ?? ''),
      );
    }

    return map;
  }, [channelVideos, calendarDays]);

  const conflictDaysCount = useMemo(() => {
    let conflicts = 0;
    for (const list of scheduledByDay.values()) {
      if (list.length > 1) conflicts += 1;
    }
    return conflicts;
  }, [scheduledByDay]);

  const scheduledCount = useMemo(
    () =>
      channelVideos.filter(
        (v) => v.status === VideoPipelineStatus.SCHEDULED && v.scheduledPublishTime,
      ).length,
    [channelVideos],
  );

  const applyReschedule = async (
    videoId: string,
    targetDate: string,
    targetTime?: string,
  ) => {
    setErrorBanner(null);
    setStatusMessage(null);

    const video = videos.find((v) => v.id === videoId);
    if (!video) return;

    if (
      video.status === VideoPipelineStatus.PUBLISHED &&
      video.privacyStatus === PrivacyStatus.PUBLIC
    ) {
      setErrorBanner(
        'Video is already publicly published on YouTube and cannot be rescheduled.',
      );
      return;
    }

    const hhmm = targetTime || extractTimePart(video.scheduledPublishTime);
    const isoTimestamp = `${targetDate}T${hhmm}:00.000Z`;
    const parsedTs = Date.parse(isoTimestamp);
    if (Number.isNaN(parsedTs) || parsedTs <= nowProvider().getTime() + 60_000) {
      setErrorBanner(
        'scheduledPublishTime must be at least 60 seconds in the future.',
      );
      return;
    }

    setIsBusy(true);
    try {
      await onRescheduleVideo?.(video.id, isoTimestamp);
      setVideos((prev) =>
        prev.map((item) =>
          item.id === video.id
            ? {
                ...item,
                status: VideoPipelineStatus.SCHEDULED,
                privacyStatus: PrivacyStatus.PRIVATE,
                scheduledPublishTime: isoTimestamp,
              }
            : item,
        ),
      );
      setStatusMessage(
        `Scheduled "${video.title}" for ${targetDate} at ${hhmm} UTC.`,
      );
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Failed to reschedule video',
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handleCancel = async (video: CalendarVideoItem) => {
    setErrorBanner(null);
    setStatusMessage(null);
    setIsBusy(true);
    try {
      await onCancelSchedule?.(video.id);
      setVideos((prev) =>
        prev.map((item) =>
          item.id === video.id
            ? {
                ...item,
                status: VideoPipelineStatus.SEO_REVIEW,
                scheduledPublishTime: undefined,
              }
            : item,
        ),
      );
      setStatusMessage(
        `Cancelled schedule for "${video.title}" and returned it to ready queue.`,
      );
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Failed to cancel schedule',
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handleAiAutoSchedule = async () => {
    if (unscheduledVideos.length === 0) {
      setStatusMessage('All channel drafts are already slotted on the calendar.');
      return;
    }

    setErrorBanner(null);
    setStatusMessage(null);
    setIsBusy(true);
    try {
      let assignments: Array<{ videoId: string; scheduledPublishTime: string }>;
      if (onSuggestAiSlots) {
        assignments = await onSuggestAiSlots(unscheduledVideos.map((v) => v.id));
      } else {
        const emptyDays = calendarDays.filter(
          (d) => (scheduledByDay.get(d)?.length ?? 0) === 0,
        );
        assignments = unscheduledVideos.map((v, idx) => {
          const day =
            emptyDays[idx] ?? calendarDays[idx % calendarDays.length] ?? anchorDate;
          return {
            videoId: v.id,
            scheduledPublishTime: `${day}T16:00:00.000Z`,
          };
        });
      }

      const mapByVideo = new Map(
        assignments.map((a) => [a.videoId, a.scheduledPublishTime]),
      );
      setVideos((prev) =>
        prev.map((item) => {
          const nextTime = mapByVideo.get(item.id);
          return nextTime
            ? {
                ...item,
                status: VideoPipelineStatus.SCHEDULED,
                privacyStatus: PrivacyStatus.PRIVATE,
                scheduledPublishTime: nextTime,
              }
            : item;
        }),
      );
      setStatusMessage(
        `AI scheduled ${assignments.length.toLocaleString('en-US')} ready draft(s) into collision-free slots.`,
      );
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'AI schedule suggestion failed',
      );
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-studio-bg-primary text-studio-text-primary">
      <TopNav />

      <main id="main-content" tabIndex={-1} className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center space-x-2 text-xs font-mono uppercase tracking-wider text-studio-accent-cyan">
              <CalendarDays className="w-4 h-4" />
              <span>Release Planning &amp; Drag-Reschedule</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">
              Content Release Calendar
            </h1>
            <p className="text-sm text-studio-text-secondary">
              Drag videos across release dates, manage unscheduled drafts, and keep YouTube publish windows conflict-free.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="inline-flex items-center rounded-lg bg-studio-surface-2 border border-studio-border-medium p-0.5">
              <button
                type="button"
                aria-label="7-day week view"
                onClick={() => setSpanDays(7)}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                  spanDays === 7
                    ? 'bg-studio-accent-cyan/15 text-studio-accent-cyan'
                    : 'text-studio-text-secondary hover:text-studio-text-primary'
                }`}
              >
                Week (7d)
              </button>
              <button
                type="button"
                aria-label="14-day sprint view"
                onClick={() => setSpanDays(14)}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                  spanDays === 14
                    ? 'bg-studio-accent-cyan/15 text-studio-accent-cyan'
                    : 'text-studio-text-secondary hover:text-studio-text-primary'
                }`}
              >
                Sprint (14d)
              </button>
            </div>

            <div className="inline-flex items-center space-x-1">
              <button
                type="button"
                aria-label="Previous calendar window"
                onClick={() => setAnchorDate((prev) => addDaysUtc(prev, -7))}
                className="p-2 rounded-lg bg-studio-surface-2 hover:bg-studio-surface-1 border border-studio-border-medium text-studio-text-secondary"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="px-3 py-1.5 rounded-lg bg-studio-surface-2 border border-studio-border-subtle text-xs font-mono">
                {anchorDate} → {calendarDays[calendarDays.length - 1]}
              </span>
              <button
                type="button"
                aria-label="Next calendar window"
                onClick={() => setAnchorDate((prev) => addDaysUtc(prev, 7))}
                className="p-2 rounded-lg bg-studio-surface-2 hover:bg-studio-surface-1 border border-studio-border-medium text-studio-text-secondary"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => void handleAiAutoSchedule()}
              disabled={isBusy}
              className="inline-flex items-center space-x-2 px-4 py-2 rounded-lg bg-studio-accent-cyan text-studio-bg-primary text-xs font-semibold hover:opacity-90 disabled:opacity-50"
            >
              <Sparkles className="w-4 h-4" />
              <span>AI Auto-Schedule Ready</span>
            </button>
          </div>
        </div>

        <section
          aria-label="Calendar Summary"
          className="grid grid-cols-1 sm:grid-cols-3 gap-4"
        >
          <div className="glass-panel rounded-xl p-4 space-y-1">
            <span className="text-xs font-mono uppercase text-studio-text-muted">
              Scheduled Releases
            </span>
            <p className="text-2xl font-bold text-studio-accent-cyan">
              {scheduledCount.toLocaleString('en-US')}
            </p>
          </div>
          <div className="glass-panel rounded-xl p-4 space-y-1">
            <span className="text-xs font-mono uppercase text-studio-text-muted">
              Ready To Slot
            </span>
            <p className="text-2xl font-bold text-studio-accent-amber">
              {unscheduledVideos.length.toLocaleString('en-US')}
            </p>
          </div>
          <div className="glass-panel rounded-xl p-4 space-y-1">
            <span className="text-xs font-mono uppercase text-studio-text-muted">
              Same-Day Overlaps
            </span>
            <p
              className={`text-2xl font-bold ${
                conflictDaysCount > 0
                  ? 'text-studio-accent-amber'
                  : 'text-studio-accent-emerald'
              }`}
            >
              {conflictDaysCount.toLocaleString('en-US')}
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

        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Unscheduled Ready Queue */}
          <aside
            aria-label="Unscheduled Ready Queue"
            className="xl:col-span-3 glass-panel rounded-xl p-4 space-y-4 border border-studio-border-subtle"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold flex items-center space-x-2">
                <CalendarClock className="w-4 h-4 text-studio-accent-amber" />
                <span>Unscheduled Ready ({unscheduledVideos.length.toLocaleString('en-US')})</span>
              </h2>
            </div>

            {unscheduledVideos.length === 0 ? (
              <p className="text-xs text-studio-text-secondary">
                No unscheduled drafts queued for this channel.
              </p>
            ) : (
              <div className="space-y-3">
                {unscheduledVideos.map((draft) => {
                  const chosenDate = quickAssignDateByVideo[draft.id] || calendarDays[0] || anchorDate;
                  const chosenTime = quickAssignTimeByVideo[draft.id] || '16:00';
                  return (
                    <div
                      key={draft.id}
                      draggable
                      onDragStart={(e) => {
                        setDraggingVideoId(draft.id);
                        e.dataTransfer?.setData('text/plain', draft.id);
                      }}
                      onDragEnd={() => {
                        setDraggingVideoId(null);
                        setDragOverDate(null);
                      }}
                      aria-label={`Unscheduled draft ${draft.title}`}
                      className="p-3 rounded-lg bg-studio-surface-2 border border-studio-border-medium space-y-2.5 cursor-grab"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-[11px] font-mono text-studio-accent-amber">
                          {draft.channelTitle ?? draft.channelId}
                        </span>
                        <GripVertical className="w-3.5 h-3.5 text-studio-text-muted shrink-0" />
                      </div>
                      <p className="text-xs font-semibold text-studio-text-primary">
                        {draft.title}
                      </p>

                      <div className="grid grid-cols-2 gap-1.5">
                        <select
                          aria-label={`Slot date for ${draft.title}`}
                          value={chosenDate}
                          onChange={(e) =>
                            setQuickAssignDateByVideo((prev) => ({
                              ...prev,
                              [draft.id]: e.target.value,
                            }))
                          }
                          className="px-2 py-1 rounded bg-studio-surface-1 border border-studio-border-subtle text-[11px] font-mono"
                        >
                          {calendarDays.map((d) => (
                            <option key={d} value={d}>
                              {d}
                            </option>
                          ))}
                        </select>
                        <input
                          type="text"
                          aria-label={`Slot time UTC for ${draft.title}`}
                          value={chosenTime}
                          onChange={(e) =>
                            setQuickAssignTimeByVideo((prev) => ({
                              ...prev,
                              [draft.id]: e.target.value,
                            }))
                          }
                          className="px-2 py-1 rounded bg-studio-surface-1 border border-studio-border-subtle text-[11px] font-mono"
                        />
                      </div>

                      <button
                        type="button"
                        onClick={() => void applyReschedule(draft.id, chosenDate, chosenTime)}
                        className="w-full py-1.5 rounded bg-studio-accent-amber/15 hover:bg-studio-accent-amber/25 text-studio-accent-amber text-xs font-semibold"
                      >
                        Schedule Slot
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </aside>

          {/* Editorial Calendar Grid */}
          <section
            aria-label="Editorial Calendar Grid"
            className="xl:col-span-9 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7 gap-3"
          >
            {calendarDays.map((day) => {
              const { weekday, label } = formatDayHeading(day);
              const items = scheduledByDay.get(day) ?? [];
              const isDropHighlight = dragOverDate === day;

              return (
                <div
                  key={day}
                  data-date={day}
                  aria-label={`Day ${day}`}
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (dragOverDate !== day) setDragOverDate(day);
                  }}
                  onDragLeave={() => {
                    if (dragOverDate === day) setDragOverDate(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const droppedId =
                      e.dataTransfer?.getData('text/plain') || draggingVideoId;
                    setDragOverDate(null);
                    setDraggingVideoId(null);
                    if (droppedId) {
                      void applyReschedule(droppedId, day);
                    }
                  }}
                  className={`glass-panel rounded-xl p-3 min-h-[260px] flex flex-col gap-2.5 border transition-colors ${
                    isDropHighlight
                      ? 'border-studio-accent-cyan bg-studio-accent-cyan/10'
                      : 'border-studio-border-subtle'
                  }`}
                >
                  <div className="flex items-center justify-between pb-2 border-b border-studio-border-subtle">
                    <div>
                      <p className="text-[11px] font-mono uppercase text-studio-text-muted">
                        {weekday}
                      </p>
                      <p className="text-xs font-bold text-studio-text-primary">{label}</p>
                    </div>
                    {items.length > 1 && (
                      <span
                        title="Multiple releases on same day"
                        className="inline-flex items-center space-x-1 text-[10px] font-mono px-1.5 py-0.5 rounded bg-studio-accent-amber/15 text-studio-accent-amber"
                      >
                        <AlertTriangle className="w-3 h-3" />
                        <span>{items.length}</span>
                      </span>
                    )}
                  </div>

                  <div className="flex-1 space-y-2">
                    {items.length === 0 ? (
                      <div className="h-full min-h-[120px] flex items-center justify-center border border-dashed border-studio-border-subtle rounded-lg p-2 text-center text-[11px] text-studio-text-muted">
                        Drop video here
                      </div>
                    ) : (
                      items.map((video) => {
                        const isPublished =
                          video.status === VideoPipelineStatus.PUBLISHED &&
                          video.privacyStatus === PrivacyStatus.PUBLIC;
                        const timeLabel = extractTimePart(video.scheduledPublishTime);

                        return (
                          <article
                            key={video.id}
                            draggable
                            onDragStart={(e) => {
                              setDraggingVideoId(video.id);
                              e.dataTransfer?.setData('text/plain', video.id);
                            }}
                            onDragEnd={() => {
                              setDraggingVideoId(null);
                              setDragOverDate(null);
                            }}
                            aria-label={`Calendar video ${video.title}`}
                            className="p-2.5 rounded-lg bg-studio-surface-2 border border-studio-border-medium space-y-2 cursor-grab"
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span
                                className={`text-[10px] font-mono uppercase px-1.5 py-0.5 rounded ${
                                  isPublished
                                    ? 'bg-studio-accent-emerald/15 text-studio-accent-emerald'
                                    : 'bg-studio-accent-cyan/15 text-studio-accent-cyan'
                                }`}
                              >
                                {video.status}
                              </span>
                              <span className="inline-flex items-center space-x-1 text-[10px] font-mono text-studio-text-muted">
                                <Clock className="w-3 h-3" />
                                <span>{timeLabel}</span>
                              </span>
                            </div>

                            <h3 className="text-xs font-semibold text-studio-text-primary leading-snug">
                              {video.title}
                            </h3>

                            <p className="text-[10px] text-studio-text-muted truncate">
                              {video.channelTitle ?? video.channelId}
                            </p>

                            {!isPublished && (
                              <div className="pt-1 border-t border-studio-border-subtle flex items-center justify-between gap-1">
                                <select
                                  aria-label={`Move ${video.title} to date`}
                                  value={day}
                                  onChange={(e) =>
                                    void applyReschedule(video.id, e.target.value)
                                  }
                                  className="min-w-0 flex-1 px-1.5 py-1 rounded bg-studio-surface-1 border border-studio-border-subtle text-[10px] font-mono"
                                >
                                  {calendarDays.map((targetDay) => (
                                    <option key={targetDay} value={targetDay}>
                                      {targetDay}
                                    </option>
                                  ))}
                                </select>
                                <button
                                  type="button"
                                  aria-label={`Cancel schedule for ${video.title}`}
                                  onClick={() => void handleCancel(video)}
                                  className="p-1 rounded text-studio-text-muted hover:text-studio-accent-red"
                                  title="Cancel schedule"
                                >
                                  <XCircle className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}
                          </article>
                        );
                      })
                    )}
                  </div>
                </div>
              );
            })}
          </section>
        </div>
      </main>
    </div>
  );
};
