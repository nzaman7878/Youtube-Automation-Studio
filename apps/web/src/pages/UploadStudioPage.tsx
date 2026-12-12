import React, { useMemo, useState } from 'react';
import {
  PrivacyStatus,
  YOUTUBE_THUMBNAIL_MAX_BYTES,
  validateAssetConstraints,
  type InitiateResumableUploadInput,
} from '@yt-studio/shared';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Film,
  Image as ImageIcon,
  Pause,
  Play,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  UploadCloud,
} from 'lucide-react';
import { TopNav } from '../components/layout/TopNav';
import { formatAssetBytes } from './AssetManagerPage';
import { useChannelStore } from '../stores/channel.store';

export type UploadSessionStatus =
  | 'IDLE'
  | 'INITIATED'
  | 'UPLOADING'
  | 'PAUSED'
  | 'COMPLETED'
  | 'FAILED';

export type UploadReleaseMode = 'PRIVATE_DRAFT' | 'SCHEDULE' | 'PUBLISH_NOW';

export interface UploadStudioSessionView {
  id: string;
  videoId: string;
  channelId: string;
  title: string;
  filename: string;
  mimeType: string;
  totalBytes: number;
  uploadedBytes: number;
  chunkSizeBytes: number;
  status: UploadSessionStatus;
  privacyStatus: PrivacyStatus;
  youtubeVideoId?: string;
  updatedAt: string;
}

export interface UploadDraftOption {
  id: string;
  channelId: string;
  title: string;
  description: string;
  tags: string[];
  categoryId: string;
  privacyStatus: PrivacyStatus;
}

export const DEFAULT_UPLOAD_DRAFTS: readonly UploadDraftOption[] = [
  {
    id: 'vid-kanban-2',
    channelId: 'ch-demo-1',
    title: 'YouTube Quota Circuit Breaker Architecture',
    description:
      'Deep dive into Redis atomic token counters and reserved YouTube upload buffers.',
    tags: ['youtube api', 'redis', 'architecture'],
    categoryId: '28',
    privacyStatus: PrivacyStatus.PRIVATE,
  },
  {
    id: 'vid-kanban-3',
    channelId: 'ch-demo-2',
    title: '60s n8n HMAC Webhook Signing Tip',
    description: 'Verify n8n webhooks safely with HMAC-SHA256 replay protection.',
    tags: ['n8n', 'webhooks', 'security'],
    categoryId: '28',
    privacyStatus: PrivacyStatus.PRIVATE,
  },
];

export const DEFAULT_UPLOAD_SESSIONS: readonly UploadStudioSessionView[] = [
  {
    id: 'up-sess-1',
    videoId: 'vid-kanban-1',
    channelId: 'ch-demo-1',
    title: 'Resumable Chunked Upload Guide 2026',
    filename: 'resumable-upload-master-1080p.mp4',
    mimeType: 'video/mp4',
    totalBytes: 24 * 1024 * 1024,
    uploadedBytes: 16 * 1024 * 1024,
    chunkSizeBytes: 8 * 1024 * 1024,
    status: 'PAUSED',
    privacyStatus: PrivacyStatus.PRIVATE,
    updatedAt: '2026-12-07T14:20:00.000Z',
  },
];

const YOUTUBE_CATEGORIES = [
  { id: '28', label: 'Science & Technology (28)' },
  { id: '27', label: 'Education (27)' },
  { id: '22', label: 'People & Blogs (22)' },
  { id: '24', label: 'Entertainment (24)' },
  { id: '20', label: 'Gaming (20)' },
] as const;

const CHUNK_SIZE_OPTIONS = [
  { value: 4 * 1024 * 1024, label: '4 MiB chunks' },
  { value: 8 * 1024 * 1024, label: '8 MiB chunks (Recommended)' },
  { value: 16 * 1024 * 1024, label: '16 MiB chunks' },
  { value: 32 * 1024 * 1024, label: '32 MiB chunks' },
] as const;

export interface UploadStudioPageProps {
  initialSessions?: readonly UploadStudioSessionView[];
  draftVideos?: readonly UploadDraftOption[];
  onInitiateUpload?: (
    input: InitiateResumableUploadInput,
  ) =>
    | Promise<{ videoId: string; chunkSizeBytes?: number; uploadedBytes?: number } | void>
    | { videoId: string; chunkSizeBytes?: number; uploadedBytes?: number }
    | void;
  onUploadChunk?: (input: {
    videoId: string;
    offset: number;
    chunkBytes: number;
  }) =>
    | Promise<{
        uploadedBytes: number;
        completed?: boolean;
        youtubeVideoId?: string;
      } | void>
    | { uploadedBytes: number; completed?: boolean; youtubeVideoId?: string }
    | void;
  onAttachThumbnail?: (input: {
    videoId: string;
    filename: string;
    mimeType: string;
    sizeBytes: number;
  }) => Promise<void> | void;
  onScheduleOrPublish?: (input: {
    videoId: string;
    mode: UploadReleaseMode;
    privacyStatus: PrivacyStatus;
    scheduledPublishTime?: string;
  }) => Promise<void> | void;
}

export const UploadStudioPage: React.FC<UploadStudioPageProps> = ({
  initialSessions = DEFAULT_UPLOAD_SESSIONS,
  draftVideos = DEFAULT_UPLOAD_DRAFTS,
  onInitiateUpload,
  onUploadChunk,
  onAttachThumbnail,
  onScheduleOrPublish,
}) => {
  const { channels, selectedChannelId } = useChannelStore();

  const channelOptions = useMemo(() => channels.filter((c) => c.isActive), [channels]);

  const effectiveChannelId = useMemo(() => {
    if (selectedChannelId && selectedChannelId !== 'ALL') {
      return selectedChannelId;
    }
    return channelOptions[0]?.id ?? 'ch-demo-1';
  }, [selectedChannelId, channelOptions]);

  const [sessions, setSessions] = useState<UploadStudioSessionView[]>([...initialSessions]);
  const [selectedDraftId, setSelectedDraftId] = useState<string>('');

  const [videoFilename, setVideoFilename] = useState('studio-release-1080p.mp4');
  const [videoMimeType, setVideoMimeType] = useState('video/mp4');
  const [videoSizeBytesInput, setVideoSizeBytesInput] = useState(
    String(16 * 1024 * 1024),
  );
  const [chunkSizeBytes, setChunkSizeBytes] = useState<number>(8 * 1024 * 1024);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [tagsInput, setTagsInput] = useState('youtube automation, creator workflow');
  const [categoryId, setCategoryId] = useState('28');
  const [madeForKids, setMadeForKids] = useState(false);
  const [notifySubscribers, setNotifySubscribers] = useState(true);

  const [thumbFilename, setThumbFilename] = useState('');
  const [thumbMimeType, setThumbMimeType] = useState('image/png');
  const [thumbSizeBytesInput, setThumbSizeBytesInput] = useState('640000');

  const [releaseMode, setReleaseMode] = useState<UploadReleaseMode>('PRIVATE_DRAFT');
  const [privacyStatus, setPrivacyStatus] = useState<PrivacyStatus>(PrivacyStatus.PRIVATE);
  const [scheduledPublishTime, setScheduledPublishTime] = useState('');

  const [activeSessionId, setActiveSessionId] = useState<string | null>(
    initialSessions[0]?.id ?? null,
  );
  const [isBusy, setIsBusy] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const channelDrafts = useMemo(() => {
    if (!selectedChannelId || selectedChannelId === 'ALL') return [...draftVideos];
    return draftVideos.filter((d) => d.channelId === selectedChannelId);
  }, [draftVideos, selectedChannelId]);

  const channelSessions = useMemo(() => {
    if (!selectedChannelId || selectedChannelId === 'ALL') return sessions;
    return sessions.filter((s) => s.channelId === selectedChannelId);
  }, [sessions, selectedChannelId]);

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) ?? channelSessions[0] ?? null,
    [sessions, activeSessionId, channelSessions],
  );

  const parsedVideoBytes = Number.parseInt(videoSizeBytesInput, 10) || 0;
  const parsedThumbBytes = Number.parseInt(thumbSizeBytesInput, 10) || 0;

  const parsedTags = useMemo(
    () =>
      tagsInput
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
    [tagsInput],
  );
  const tagsCharLength = parsedTags.join(',').length;

  const videoConstraint = useMemo(
    () =>
      validateAssetConstraints({
        kind: 'VIDEO_FILE',
        mimeType: videoMimeType,
        sizeBytes: Math.max(1, parsedVideoBytes),
      }),
    [videoMimeType, parsedVideoBytes],
  );

  const isTitleValid = title.trim().length > 0 && title.trim().length <= 100;
  const areTagsValid = tagsCharLength <= 500;

  const activeProgressPercent = useMemo(() => {
    if (!activeSession || activeSession.totalBytes <= 0) return 0;
    return Math.min(
      100,
      Math.round((activeSession.uploadedBytes / activeSession.totalBytes) * 100),
    );
  }, [activeSession]);

  const handleLoadDraft = (draftId: string) => {
    setSelectedDraftId(draftId);
    const draft = draftVideos.find((d) => d.id === draftId);
    if (!draft) return;
    setTitle(draft.title);
    setDescription(draft.description);
    setTagsInput(draft.tags.join(', '));
    setCategoryId(draft.categoryId);
    setPrivacyStatus(draft.privacyStatus);
    setErrorBanner(null);
    setStatusMessage(`Loaded metadata from pipeline draft "${draft.title}".`);
  };

  const handleVideoFilePicked = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setVideoFilename(file.name);
    if (file.type) {
      setVideoMimeType(file.type);
    }
    setVideoSizeBytesInput(String(file.size));
    if (!title.trim()) {
      setTitle(file.name.replace(/\.[^/.]+$/, '').slice(0, 100));
    }
    setErrorBanner(null);
  };

  const handleThumbnailFilePicked = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setThumbFilename(file.name);
    if (file.type) {
      setThumbMimeType(file.type);
    }
    setThumbSizeBytesInput(String(file.size));
    setErrorBanner(null);
  };

  const handleStartUpload = async (event: React.FormEvent) => {
    event.preventDefault();
    setErrorBanner(null);
    setStatusMessage(null);

    if (!parsedVideoBytes || parsedVideoBytes <= 0) {
      setErrorBanner('Video totalBytes must be a positive integer.');
      return;
    }

    const fileCheck = validateAssetConstraints({
      kind: 'VIDEO_FILE',
      mimeType: videoMimeType,
      sizeBytes: parsedVideoBytes,
    });
    if (!fileCheck.valid) {
      setErrorBanner(fileCheck.reason ?? 'Invalid video file.');
      return;
    }

    if (!title.trim()) {
      setErrorBanner('Video title is required.');
      return;
    }
    if (title.trim().length > 100) {
      setErrorBanner('YouTube video title cannot exceed 100 characters.');
      return;
    }
    if (tagsCharLength > 500) {
      setErrorBanner('Total character count of video tags cannot exceed 500 characters.');
      return;
    }
    if (releaseMode === 'SCHEDULE') {
      const ts = Date.parse(scheduledPublishTime);
      if (!scheduledPublishTime || Number.isNaN(ts) || ts <= Date.now()) {
        setErrorBanner('Scheduled release time must be a valid future timestamp.');
        return;
      }
    }

    const payload: InitiateResumableUploadInput = {
      channelId: effectiveChannelId,
      ...(selectedDraftId ? { videoId: selectedDraftId } : {}),
      title: title.trim(),
      description,
      tags: parsedTags,
      categoryId,
      privacyStatus:
        releaseMode === 'SCHEDULE' ? PrivacyStatus.PRIVATE : privacyStatus,
      ...(releaseMode === 'SCHEDULE' && scheduledPublishTime
        ? { scheduledPublishTime: new Date(scheduledPublishTime) }
        : {}),
      mimeType: videoMimeType.trim(),
      totalBytes: parsedVideoBytes,
      chunkSizeBytes,
      notifySubscribers,
      madeForKids,
    };

    setIsBusy(true);
    try {
      const apiResponse = await onInitiateUpload?.(payload);
      const resolvedVideoId =
        (apiResponse && apiResponse.videoId) ||
        selectedDraftId ||
        `vid-upload-${Date.now()}`;
      const newSession: UploadStudioSessionView = {
        id: `up-${Date.now()}`,
        videoId: resolvedVideoId,
        channelId: effectiveChannelId,
        title: title.trim(),
        filename: videoFilename.trim() || 'upload.mp4',
        mimeType: videoMimeType.trim(),
        totalBytes: parsedVideoBytes,
        uploadedBytes: (apiResponse && apiResponse.uploadedBytes) ?? 0,
        chunkSizeBytes: (apiResponse && apiResponse.chunkSizeBytes) ?? chunkSizeBytes,
        status: 'UPLOADING',
        privacyStatus: payload.privacyStatus ?? PrivacyStatus.PRIVATE,
        updatedAt: new Date().toISOString(),
      };

      setSessions((prev) => [newSession, ...prev]);
      setActiveSessionId(newSession.id);
      setStatusMessage(
        `Initiated resumable upload session for "${newSession.title}".`,
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to initiate upload');
    } finally {
      setIsBusy(false);
    }
  };

  const handleUploadNextChunk = async () => {
    if (!activeSession) return;
    if (activeSession.status === 'COMPLETED') return;

    const remaining = activeSession.totalBytes - activeSession.uploadedBytes;
    const chunkBytes = Math.min(activeSession.chunkSizeBytes, Math.max(0, remaining));
    if (chunkBytes <= 0) return;

    setErrorBanner(null);
    setStatusMessage(null);
    setIsBusy(true);
    try {
      const chunkRes = await onUploadChunk?.({
        videoId: activeSession.videoId,
        offset: activeSession.uploadedBytes,
        chunkBytes,
      });

      const nextUploaded =
        chunkRes && typeof chunkRes.uploadedBytes === 'number'
          ? chunkRes.uploadedBytes
          : activeSession.uploadedBytes + chunkBytes;
      const isDone =
        (chunkRes && chunkRes.completed) || nextUploaded >= activeSession.totalBytes;
      const ytId =
        (chunkRes && chunkRes.youtubeVideoId) ||
        activeSession.youtubeVideoId ||
        (isDone ? `yt-${activeSession.videoId.slice(-6)}` : undefined);

      setSessions((prev) =>
        prev.map((s) =>
          s.id === activeSession.id
            ? {
                ...s,
                uploadedBytes: Math.min(s.totalBytes, nextUploaded),
                status: isDone ? 'COMPLETED' : 'UPLOADING',
                ...(ytId ? { youtubeVideoId: ytId } : {}),
                updatedAt: new Date().toISOString(),
              }
            : s,
        ),
      );
      setStatusMessage(
        isDone
          ? `Upload complete for "${activeSession.title}" (${ytId}).`
          : `Uploaded chunk for "${activeSession.title}".`,
      );
    } catch (err) {
      setSessions((prev) =>
        prev.map((s) =>
          s.id === activeSession.id ? { ...s, status: 'FAILED' } : s,
        ),
      );
      setErrorBanner(err instanceof Error ? err.message : 'Chunk upload failed');
    } finally {
      setIsBusy(false);
    }
  };

  const handleTogglePauseResume = () => {
    if (!activeSession) return;
    if (activeSession.status === 'COMPLETED') return;
    const nextStatus: UploadSessionStatus =
      activeSession.status === 'PAUSED' || activeSession.status === 'FAILED'
        ? 'UPLOADING'
        : 'PAUSED';
    setSessions((prev) =>
      prev.map((s) =>
        s.id === activeSession.id
          ? { ...s, status: nextStatus, updatedAt: new Date().toISOString() }
          : s,
      ),
    );
  };

  const handleAttachThumbnail = async () => {
    setErrorBanner(null);
    setStatusMessage(null);

    if (!thumbFilename.trim()) {
      setErrorBanner('Choose or specify a thumbnail filename first.');
      return;
    }

    const thumbCheck = validateAssetConstraints({
      kind: 'THUMBNAIL',
      mimeType: thumbMimeType,
      sizeBytes: Math.max(1, parsedThumbBytes),
    });

    if (!thumbCheck.valid) {
      setErrorBanner(
        thumbCheck.reason ??
          `Thumbnail must be PNG/JPEG and <= ${YOUTUBE_THUMBNAIL_MAX_BYTES} bytes.`,
      );
      return;
    }

    const targetVideoId = activeSession?.videoId ?? selectedDraftId;
    if (!targetVideoId) {
      setErrorBanner('Initiate an upload session or select a draft video before attaching a thumbnail.');
      return;
    }

    setIsBusy(true);
    try {
      await onAttachThumbnail?.({
        videoId: targetVideoId,
        filename: thumbFilename.trim(),
        mimeType: thumbMimeType.trim().toLowerCase(),
        sizeBytes: parsedThumbBytes,
      });
      setStatusMessage(
        `Attached thumbnail "${thumbFilename.trim()}" to video ${targetVideoId}.`,
      );
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Failed to attach thumbnail',
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handleApplyRelease = async () => {
    setErrorBanner(null);
    setStatusMessage(null);
    const targetVideoId = activeSession?.videoId ?? selectedDraftId;
    if (!targetVideoId) {
      setErrorBanner('Initiate an upload session or choose a draft before scheduling/publishing.');
      return;
    }

    if (releaseMode === 'SCHEDULE') {
      const ts = Date.parse(scheduledPublishTime);
      if (!scheduledPublishTime || Number.isNaN(ts) || ts <= Date.now()) {
        setErrorBanner('Scheduled release time must be a valid future timestamp.');
        return;
      }
    }

    const resolvedPrivacy =
      releaseMode === 'SCHEDULE'
        ? PrivacyStatus.PRIVATE
        : releaseMode === 'PUBLISH_NOW' && privacyStatus === PrivacyStatus.PRIVATE
          ? PrivacyStatus.PUBLIC
          : privacyStatus;

    setIsBusy(true);
    try {
      await onScheduleOrPublish?.({
        videoId: targetVideoId,
        mode: releaseMode,
        privacyStatus: resolvedPrivacy,
        ...(releaseMode === 'SCHEDULE' && scheduledPublishTime
          ? { scheduledPublishTime }
          : {}),
      });
      setSessions((prev) =>
        prev.map((s) =>
          s.videoId === targetVideoId ? { ...s, privacyStatus: resolvedPrivacy } : s,
        ),
      );
      setStatusMessage(
        releaseMode === 'SCHEDULE'
          ? `Scheduled release for ${scheduledPublishTime}.`
          : releaseMode === 'PUBLISH_NOW'
            ? `Published video as ${resolvedPrivacy}.`
            : 'Saved private draft release settings.',
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to update release settings');
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-studio-bg-primary text-studio-text-primary">
      <TopNav />

      <main id="main-content" tabIndex={-1} className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center space-x-2 text-xs font-mono uppercase tracking-wider text-studio-accent-cyan">
              <UploadCloud className="w-4 h-4" />
              <span>Resumable Upload &amp; Release Studio</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">Upload Studio</h1>
            <p className="text-sm text-studio-text-secondary">
              Initiate 256 KiB-aligned resumable YouTube uploads, configure SEO metadata and thumbnails, and schedule or publish releases safely.
            </p>
          </div>

          <div className="inline-flex items-center space-x-2 px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-xs font-mono text-studio-accent-emerald self-start md:self-auto">
            <ShieldCheck className="w-4 h-4" />
            <span>1,600 Upload Units · Reserved Buffer Protected</span>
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

        {statusMessage && (
          <div
            role="status"
            className="p-3.5 rounded-xl bg-studio-accent-emerald/10 border border-studio-accent-emerald/40 text-xs text-studio-accent-emerald font-medium"
          >
            {statusMessage}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left 8 columns: Upload Form + Thumbnail + Release */}
          <div className="lg:col-span-8 space-y-6">
            <form
              onSubmit={(e) => void handleStartUpload(e)}
              aria-label="Resumable Video Upload Form"
              className="glass-panel rounded-xl p-6 space-y-5 border border-studio-border-subtle"
            >
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <h2 className="text-base font-semibold flex items-center space-x-2">
                  <Film className="w-4 h-4 text-studio-accent-cyan" />
                  <span>1. Video Source &amp; Resumable Session</span>
                </h2>

                <div className="flex items-center gap-3">
                  <select
                    aria-label="Load pipeline draft"
                    value={selectedDraftId}
                    onChange={(e) => handleLoadDraft(e.target.value)}
                    className="px-3 py-1.5 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-xs text-studio-text-primary focus:outline-none focus:border-studio-accent-cyan"
                  >
                    <option value="">New standalone upload</option>
                    {channelDrafts.map((d) => (
                      <option key={d.id} value={d.id}>
                        Draft: {d.title}
                      </option>
                    ))}
                  </select>

                  <label className="text-xs font-semibold text-studio-accent-cyan cursor-pointer hover:underline">
                    <span>Pick Video File</span>
                    <input
                      type="file"
                      accept="video/*"
                      aria-label="Select video file"
                      onChange={handleVideoFilePicked}
                      className="sr-only"
                    />
                  </label>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
                <div className="sm:col-span-2 space-y-1">
                  <label className="text-xs font-medium text-studio-text-secondary block">
                    Filename
                  </label>
                  <input
                    type="text"
                    aria-label="Video filename"
                    value={videoFilename}
                    onChange={(e) => setVideoFilename(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary focus:outline-none focus:border-studio-accent-cyan"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-medium text-studio-text-secondary block">
                    MIME Type
                  </label>
                  <input
                    type="text"
                    aria-label="Video MIME type"
                    value={videoMimeType}
                    onChange={(e) => setVideoMimeType(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary focus:outline-none focus:border-studio-accent-cyan"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-medium text-studio-text-secondary block">
                    File Size (bytes)
                  </label>
                  <input
                    type="number"
                    aria-label="Video size bytes"
                    value={videoSizeBytesInput}
                    onChange={(e) => setVideoSizeBytesInput(e.target.value)}
                    min={1}
                    className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary focus:outline-none focus:border-studio-accent-cyan"
                  />
                </div>
              </div>

              <div className="pt-2 border-t border-studio-border-subtle space-y-4">
                <h2 className="text-base font-semibold flex items-center space-x-2">
                  <Sparkles className="w-4 h-4 text-studio-accent-amber" />
                  <span>2. YouTube Metadata &amp; SEO</span>
                </h2>

                <div className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <label className="font-medium text-studio-text-secondary">
                      Video Title
                    </label>
                    <span
                      className={`font-mono ${
                        title.trim().length > 100
                          ? 'text-studio-accent-red'
                          : 'text-studio-text-muted'
                      }`}
                    >
                      {title.trim().length.toLocaleString('en-US')}/100
                    </span>
                  </div>
                  <input
                    type="text"
                    aria-label="Video title"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Enter compelling YouTube title (max 100 chars)..."
                    className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary focus:outline-none focus:border-studio-accent-cyan"
                  />
                </div>

                <div className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <label className="font-medium text-studio-text-secondary">
                      Description
                    </label>
                    <span className="font-mono text-studio-text-muted">
                      {description.length.toLocaleString('en-US')}/5,000
                    </span>
                  </div>
                  <textarea
                    rows={3}
                    aria-label="Video description"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Chapters, links, and summary..."
                    className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary focus:outline-none focus:border-studio-accent-cyan"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-4">
                  <div className="sm:col-span-6 space-y-1">
                    <div className="flex justify-between text-xs">
                      <label className="font-medium text-studio-text-secondary">
                        Tags (comma-separated)
                      </label>
                      <span
                        className={`font-mono ${
                          tagsCharLength > 500
                            ? 'text-studio-accent-red'
                            : 'text-studio-text-muted'
                        }`}
                      >
                        {tagsCharLength.toLocaleString('en-US')}/500
                      </span>
                    </div>
                    <input
                      type="text"
                      aria-label="Video tags"
                      value={tagsInput}
                      onChange={(e) => setTagsInput(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary focus:outline-none focus:border-studio-accent-cyan"
                    />
                  </div>

                  <div className="sm:col-span-3 space-y-1">
                    <label className="text-xs font-medium text-studio-text-secondary block">
                      Category
                    </label>
                    <select
                      aria-label="YouTube category"
                      value={categoryId}
                      onChange={(e) => setCategoryId(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary focus:outline-none focus:border-studio-accent-cyan"
                    >
                      {YOUTUBE_CATEGORIES.map((cat) => (
                        <option key={cat.id} value={cat.id}>
                          {cat.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="sm:col-span-3 space-y-1">
                    <label className="text-xs font-medium text-studio-text-secondary block">
                      Chunk Size
                    </label>
                    <select
                      aria-label="Upload chunk size"
                      value={chunkSizeBytes}
                      onChange={(e) => setChunkSizeBytes(Number(e.target.value))}
                      className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary focus:outline-none focus:border-studio-accent-cyan"
                    >
                      {CHUNK_SIZE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
                  <div className="flex flex-wrap items-center gap-5 text-xs text-studio-text-secondary">
                    <label className="inline-flex items-center space-x-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={notifySubscribers}
                        onChange={(e) => setNotifySubscribers(e.target.checked)}
                      />
                      <span>Notify subscribers</span>
                    </label>
                    <label className="inline-flex items-center space-x-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={madeForKids}
                        onChange={(e) => setMadeForKids(e.target.checked)}
                      />
                      <span>Made for kids</span>
                    </label>
                  </div>

                  <button
                    type="submit"
                    disabled={isBusy}
                    className="inline-flex items-center space-x-2 px-4 py-2 rounded-lg bg-studio-accent-red hover:bg-studio-accent-red-hover text-white text-sm font-semibold shadow-glow-red disabled:opacity-50"
                  >
                    <UploadCloud className="w-4 h-4" />
                    <span>Initiate &amp; Start Upload</span>
                  </button>
                </div>
              </div>
            </form>

            {/* Thumbnail & Release Controls */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <section
                aria-label="Thumbnail attachment"
                className="glass-panel rounded-xl p-5 space-y-4 border border-studio-border-subtle"
              >
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold flex items-center space-x-2">
                    <ImageIcon className="w-4 h-4 text-studio-accent-cyan" />
                    <span>3. Thumbnail (2 MiB Max)</span>
                  </h2>
                  <label className="text-xs font-semibold text-studio-accent-cyan cursor-pointer hover:underline">
                    <span>Pick Image</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg"
                      aria-label="Select thumbnail file"
                      onChange={handleThumbnailFilePicked}
                      className="sr-only"
                    />
                  </label>
                </div>

                <div className="space-y-2">
                  <input
                    type="text"
                    aria-label="Thumbnail filename"
                    value={thumbFilename}
                    onChange={(e) => setThumbFilename(e.target.value)}
                    placeholder="e.g. hero-thumb.png"
                    className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      aria-label="Thumbnail MIME type"
                      value={thumbMimeType}
                      onChange={(e) => setThumbMimeType(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-xs text-studio-text-primary"
                    />
                    <input
                      type="number"
                      aria-label="Thumbnail size bytes"
                      value={thumbSizeBytesInput}
                      onChange={(e) => setThumbSizeBytesInput(e.target.value)}
                      min={1}
                      className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-xs text-studio-text-primary"
                    />
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => void handleAttachThumbnail()}
                  disabled={isBusy}
                  className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 hover:bg-studio-accent-cyan/15 border border-studio-border-medium text-xs font-semibold text-studio-accent-cyan"
                >
                  Attach Thumbnail to Session
                </button>
              </section>

              <section
                aria-label="Visibility and Schedule"
                className="glass-panel rounded-xl p-5 space-y-4 border border-studio-border-subtle"
              >
                <h2 className="text-sm font-semibold flex items-center space-x-2">
                  <CalendarClock className="w-4 h-4 text-studio-accent-emerald" />
                  <span>4. Visibility &amp; Schedule</span>
                </h2>

                <div className="space-y-2">
                  <label className="text-xs font-medium text-studio-text-secondary block">
                    Release Mode
                  </label>
                  <select
                    aria-label="Release mode"
                    value={releaseMode}
                    onChange={(e) => setReleaseMode(e.target.value as UploadReleaseMode)}
                    className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary"
                  >
                    <option value="PRIVATE_DRAFT">Private / Unlisted Draft</option>
                    <option value="SCHEDULE">Schedule Premiere / Publish</option>
                    <option value="PUBLISH_NOW">Publish Immediately</option>
                  </select>

                  {releaseMode === 'SCHEDULE' ? (
                    <div className="space-y-1">
                      <label className="text-xs font-medium text-studio-text-secondary block">
                        Scheduled Publish Timestamp (ISO / Local)
                      </label>
                      <input
                        type="text"
                        aria-label="Scheduled publish time"
                        value={scheduledPublishTime}
                        onChange={(e) => setScheduledPublishTime(e.target.value)}
                        placeholder="2027-01-15T16:00:00.000Z"
                        className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-xs font-mono text-studio-text-primary"
                      />
                    </div>
                  ) : (
                    <div className="space-y-1">
                      <label className="text-xs font-medium text-studio-text-secondary block">
                        Privacy Status
                      </label>
                      <select
                        aria-label="Privacy status"
                        value={privacyStatus}
                        onChange={(e) =>
                          setPrivacyStatus(e.target.value as PrivacyStatus)
                        }
                        className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary"
                      >
                        <option value={PrivacyStatus.PRIVATE}>Private</option>
                        <option value={PrivacyStatus.UNLISTED}>Unlisted</option>
                        <option value={PrivacyStatus.PUBLIC}>Public</option>
                      </select>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => void handleApplyRelease()}
                  disabled={isBusy}
                  className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 hover:bg-studio-accent-emerald/15 border border-studio-border-medium text-xs font-semibold text-studio-accent-emerald"
                >
                  Apply Release Settings
                </button>
              </section>
            </div>
          </div>

          {/* Right 4 columns: Active Session Progress + Preflight Checks */}
          <aside className="lg:col-span-4 space-y-6">
            <section
              aria-label="Active Upload Session"
              className="glass-panel rounded-xl p-5 space-y-4 border border-studio-border-medium"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold">Active Upload Session</h2>
                {activeSession && (
                  <span className="text-xs font-mono px-2 py-0.5 rounded bg-studio-surface-2 text-studio-accent-cyan border border-studio-border-subtle">
                    {activeSession.status}
                  </span>
                )}
              </div>

              {activeSession ? (
                <div className="space-y-4">
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-studio-text-primary">
                      {activeSession.title}
                    </p>
                    <p className="text-xs font-mono text-studio-text-muted">
                      {activeSession.filename} · {formatAssetBytes(activeSession.totalBytes)}
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex justify-between text-xs font-mono">
                      <span>Progress</span>
                      <span>{activeProgressPercent.toLocaleString('en-US')}%</span>
                    </div>
                    <div
                      role="progressbar"
                      aria-label="Upload progress"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={activeProgressPercent}
                      className="w-full h-2.5 rounded-full bg-studio-surface-2 overflow-hidden"
                    >
                      <div
                        className="h-full bg-studio-accent-cyan transition-all"
                        style={{ width: `${activeProgressPercent}%` }}
                      />
                    </div>
                    <p className="text-[11px] font-mono text-studio-text-secondary">
                      {formatAssetBytes(activeSession.uploadedBytes)} /{' '}
                      {formatAssetBytes(activeSession.totalBytes)} uploaded
                    </p>
                  </div>

                  {activeSession.youtubeVideoId && (
                    <div className="p-2.5 rounded-lg bg-studio-accent-emerald/10 border border-studio-accent-emerald/30 text-xs font-mono text-studio-accent-emerald">
                      YouTube ID: {activeSession.youtubeVideoId}
                    </div>
                  )}

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleUploadNextChunk()}
                      disabled={
                        isBusy ||
                        activeSession.status === 'COMPLETED' ||
                        activeSession.status === 'PAUSED'
                      }
                      className="flex-1 px-3 py-2 rounded-lg bg-studio-accent-cyan text-studio-bg-primary text-xs font-semibold hover:opacity-90 disabled:opacity-50"
                    >
                      Upload Next Chunk
                    </button>

                    <button
                      type="button"
                      onClick={handleTogglePauseResume}
                      disabled={activeSession.status === 'COMPLETED'}
                      aria-label={
                        activeSession.status === 'PAUSED' ||
                        activeSession.status === 'FAILED'
                          ? 'Resume upload'
                          : 'Pause upload'
                      }
                      className="px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-xs font-semibold text-studio-text-primary disabled:opacity-50 inline-flex items-center space-x-1"
                    >
                      {activeSession.status === 'PAUSED' ? (
                        <>
                          <Play className="w-3.5 h-3.5" />
                          <span>Resume</span>
                        </>
                      ) : activeSession.status === 'FAILED' ? (
                        <>
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Retry</span>
                        </>
                      ) : (
                        <>
                          <Pause className="w-3.5 h-3.5" />
                          <span>Pause</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-studio-text-secondary">
                  No upload session active yet. Fill out the upload form to start.
                </p>
              )}
            </section>

            <section
              aria-label="Pre-Flight Readiness Checklist"
              className="glass-panel rounded-xl p-5 space-y-3 border border-studio-border-subtle"
            >
              <h2 className="text-sm font-semibold">Pre-Flight Checklist</h2>
              <ul className="space-y-2 text-xs">
                <li className="flex items-center space-x-2">
                  {videoConstraint.valid && parsedVideoBytes > 0 ? (
                    <CheckCircle2 className="w-4 h-4 text-studio-accent-emerald shrink-0" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-studio-accent-amber shrink-0" />
                  )}
                  <span>Video container &amp; size (&lt;= 256 GB)</span>
                </li>
                <li className="flex items-center space-x-2">
                  {isTitleValid ? (
                    <CheckCircle2 className="w-4 h-4 text-studio-accent-emerald shrink-0" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-studio-accent-amber shrink-0" />
                  )}
                  <span>Title within 1–100 characters</span>
                </li>
                <li className="flex items-center space-x-2">
                  {areTagsValid ? (
                    <CheckCircle2 className="w-4 h-4 text-studio-accent-emerald shrink-0" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-studio-accent-amber shrink-0" />
                  )}
                  <span>Combined tags &lt;= 500 characters</span>
                </li>
                <li className="flex items-center space-x-2">
                  <CheckCircle2 className="w-4 h-4 text-studio-accent-emerald shrink-0" />
                  <span>Quota reserved (1,600 units protected)</span>
                </li>
              </ul>
            </section>

            {channelSessions.length > 0 && (
              <section
                aria-label="Upload Sessions Queue"
                className="glass-panel rounded-xl p-5 space-y-3 border border-studio-border-subtle"
              >
                <h2 className="text-sm font-semibold">Channel Sessions</h2>
                <div className="space-y-2">
                  {channelSessions.map((sess) => (
                    <button
                      key={sess.id}
                      type="button"
                      onClick={() => setActiveSessionId(sess.id)}
                      className={`w-full text-left p-2.5 rounded-lg border text-xs transition-colors ${
                        activeSession?.id === sess.id
                          ? 'bg-studio-accent-cyan/10 border-studio-accent-cyan/50'
                          : 'bg-studio-surface-2 border-studio-border-subtle hover:border-studio-border-medium'
                      }`}
                    >
                      <div className="flex justify-between font-semibold">
                        <span className="truncate">{sess.title}</span>
                        <span className="font-mono ml-2">{sess.status}</span>
                      </div>
                      <p className="text-[11px] text-studio-text-muted truncate">
                        {sess.filename}
                      </p>
                    </button>
                  ))}
                </div>
              </section>
            )}
          </aside>
        </div>
      </main>
    </div>
  );
};
