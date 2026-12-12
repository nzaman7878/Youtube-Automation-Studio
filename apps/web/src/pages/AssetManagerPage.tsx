import React, { useMemo, useState } from 'react';
import {
  MediaAssetKindEnum,
  validateAssetConstraints,
  type CreateMediaAssetInput,
  type MediaAssetKind,
} from '@yt-studio/shared';
import {
  Captions,
  Film,
  FolderOpen,
  HardDrive,
  Image as ImageIcon,
  Link2,
  Music,
  Plus,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { TopNav } from '../components/layout/TopNav';
import { useChannelStore } from '../stores/channel.store';

export interface MediaAssetViewItem {
  id: string;
  channelId: string;
  videoId?: string;
  kind: MediaAssetKind;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  storageKey: string;
  publicUrl?: string;
  width?: number;
  height?: number;
  durationSeconds?: number;
  tags: string[];
  createdAt: string;
}

export interface AssetTargetVideoOption {
  id: string;
  channelId: string;
  title: string;
}

export const DEFAULT_DEMO_ASSET_VIDEOS: readonly AssetTargetVideoOption[] = [
  {
    id: 'vid-kanban-2',
    channelId: 'ch-demo-1',
    title: 'YouTube Quota Circuit Breaker Architecture',
  },
  {
    id: 'vid-kanban-1',
    channelId: 'ch-demo-1',
    title: 'Resumable Chunked Upload Guide 2026',
  },
  {
    id: 'vid-kanban-3',
    channelId: 'ch-demo-2',
    title: '60s n8n HMAC Webhook Signing Tip',
  },
];

export const DEFAULT_DEMO_ASSETS: readonly MediaAssetViewItem[] = [
  {
    id: 'asset-thumb-1',
    channelId: 'ch-demo-1',
    videoId: 'vid-kanban-2',
    kind: 'THUMBNAIL',
    filename: 'quota-circuit-breaker-thumb.png',
    mimeType: 'image/png',
    sizeBytes: 642_800,
    storageKey: 'ws/demo-ws/assets/quota-circuit-breaker-thumb.png',
    publicUrl: 'https://cdn.ytstudio.local/thumbnails/quota-circuit-breaker.png',
    width: 1280,
    height: 720,
    tags: ['thumbnail', 'high-contrast', 'architecture'],
    createdAt: '2026-04-08T10:15:00.000Z',
  },
  {
    id: 'asset-video-1',
    channelId: 'ch-demo-1',
    videoId: 'vid-kanban-1',
    kind: 'VIDEO_FILE',
    filename: 'resumable-upload-master-1080p.mp4',
    mimeType: 'video/mp4',
    sizeBytes: 428_500_000,
    storageKey: 'ws/demo-ws/assets/resumable-upload-master-1080p.mp4',
    width: 1920,
    height: 1080,
    durationSeconds: 745,
    tags: ['master', '1080p', 'h264'],
    createdAt: '2026-04-08T09:00:00.000Z',
  },
  {
    id: 'asset-srt-1',
    channelId: 'ch-demo-1',
    kind: 'CAPTIONS_SRT',
    filename: 'quota-circuit-breaker-en.srt',
    mimeType: 'application/x-subrip',
    sizeBytes: 42_180,
    storageKey: 'ws/demo-ws/assets/quota-circuit-breaker-en.srt',
    tags: ['en-US', 'captions'],
    createdAt: '2026-04-08T08:40:00.000Z',
  },
  {
    id: 'asset-audio-1',
    channelId: 'ch-demo-2',
    videoId: 'vid-kanban-3',
    kind: 'AUDIO_TRACK',
    filename: 'lofi-synth-bed-60s.wav',
    mimeType: 'audio/wav',
    sizeBytes: 12_400_000,
    storageKey: 'ws/demo-ws/assets/lofi-synth-bed-60s.wav',
    durationSeconds: 60,
    tags: ['shorts', 'bgm'],
    createdAt: '2026-04-07T16:30:00.000Z',
  },
];

const DEFAULT_MIME_BY_KIND: Record<MediaAssetKind, string> = {
  THUMBNAIL: 'image/png',
  VIDEO_FILE: 'video/mp4',
  CAPTIONS_SRT: 'application/x-subrip',
  B_ROLL_CLIP: 'video/mp4',
  AUDIO_TRACK: 'audio/mpeg',
};

const KIND_LABELS: Record<MediaAssetKind, string> = {
  THUMBNAIL: 'Thumbnails',
  VIDEO_FILE: 'Video Masters',
  CAPTIONS_SRT: 'Captions (.srt)',
  B_ROLL_CLIP: 'B-Roll Clips',
  AUDIO_TRACK: 'Audio Tracks',
};

export function formatAssetBytes(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  if (bytes >= 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${bytes.toLocaleString('en-US')} B`;
}

function getKindIcon(kind: MediaAssetKind): React.ReactNode {
  switch (kind) {
    case 'THUMBNAIL':
      return <ImageIcon className="w-4 h-4 text-studio-accent-cyan" />;
    case 'VIDEO_FILE':
    case 'B_ROLL_CLIP':
      return <Film className="w-4 h-4 text-studio-accent-amber" />;
    case 'CAPTIONS_SRT':
      return <Captions className="w-4 h-4 text-studio-accent-emerald" />;
    case 'AUDIO_TRACK':
      return <Music className="w-4 h-4 text-studio-accent-red" />;
  }
}

export interface AssetManagerPageProps {
  initialAssets?: readonly MediaAssetViewItem[];
  targetVideos?: readonly AssetTargetVideoOption[];
  onCreateAsset?: (input: CreateMediaAssetInput) => Promise<void> | void;
  onAttachAsset?: (assetId: string, videoId: string) => Promise<void> | void;
  onDeleteAsset?: (assetId: string) => Promise<void> | void;
}

export const AssetManagerPage: React.FC<AssetManagerPageProps> = ({
  initialAssets = DEFAULT_DEMO_ASSETS,
  targetVideos = DEFAULT_DEMO_ASSET_VIDEOS,
  onCreateAsset,
  onAttachAsset,
  onDeleteAsset,
}) => {
  const { selectedChannelId } = useChannelStore();
  const [assets, setAssets] = useState<MediaAssetViewItem[]>([...initialAssets]);
  const [kindFilter, setKindFilter] = useState<'ALL' | MediaAssetKind>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [showUploadForm, setShowUploadForm] = useState(false);

  const [kind, setKind] = useState<MediaAssetKind>('THUMBNAIL');
  const [filename, setFilename] = useState('');
  const [mimeType, setMimeType] = useState(DEFAULT_MIME_BY_KIND.THUMBNAIL);
  const [sizeBytesInput, setSizeBytesInput] = useState('524288');
  const [tagsInput, setTagsInput] = useState('');
  const [initialVideoId, setInitialVideoId] = useState('');
  const [attachSelectionByAsset, setAttachSelectionByAsset] = useState<Record<string, string>>({});

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const channelAssets = useMemo(() => {
    if (!selectedChannelId || selectedChannelId === 'ALL') return assets;
    return assets.filter((item) => item.channelId === selectedChannelId);
  }, [assets, selectedChannelId]);

  const channelVideos = useMemo(() => {
    if (!selectedChannelId || selectedChannelId === 'ALL') return [...targetVideos];
    const filtered = targetVideos.filter((v) => v.channelId === selectedChannelId);
    return filtered.length > 0 ? filtered : [...targetVideos];
  }, [targetVideos, selectedChannelId]);

  const visibleAssets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return channelAssets.filter((item) => {
      if (kindFilter !== 'ALL' && item.kind !== kindFilter) return false;
      if (!q) return true;
      return (
        item.filename.toLowerCase().includes(q) ||
        item.storageKey.toLowerCase().includes(q) ||
        item.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [channelAssets, kindFilter, searchQuery]);

  const summary = useMemo(() => {
    let totalBytes = 0;
    let thumbnailCount = 0;
    let videoAndCaptionsCount = 0;
    const byKind = {} as Record<MediaAssetKind, number>;
    for (const k of MediaAssetKindEnum.options) {
      byKind[k] = 0;
    }

    for (const item of channelAssets) {
      totalBytes += item.sizeBytes;
      byKind[item.kind] += 1;
      if (item.kind === 'THUMBNAIL') thumbnailCount += 1;
      if (item.kind === 'VIDEO_FILE' || item.kind === 'CAPTIONS_SRT') {
        videoAndCaptionsCount += 1;
      }
    }

    return {
      totalFiles: channelAssets.length,
      totalBytes,
      thumbnailCount,
      videoAndCaptionsCount,
      byKind,
    };
  }, [channelAssets]);

  const videoTitleLookup = useMemo(() => {
    const map = new Map<string, string>();
    for (const v of targetVideos) {
      map.set(v.id, v.title);
    }
    return map;
  }, [targetVideos]);

  const handleKindChange = (nextKind: MediaAssetKind) => {
    setKind(nextKind);
    setMimeType(DEFAULT_MIME_BY_KIND[nextKind]);
    setErrorBanner(null);
  };

  const handleFilePicked = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setFilename(file.name);
    if (file.type) {
      setMimeType(file.type);
    }
    setSizeBytesInput(String(file.size));
    setErrorBanner(null);
  };

  const handleCreateSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setErrorBanner(null);
    setStatusMessage(null);

    const parsedSize = Number.parseInt(sizeBytesInput, 10);
    if (!filename.trim()) {
      setErrorBanner('Asset filename is required.');
      return;
    }
    if (!Number.isFinite(parsedSize) || parsedSize <= 0) {
      setErrorBanner('Asset sizeBytes must be a positive integer.');
      return;
    }

    const constraintCheck = validateAssetConstraints({
      kind,
      mimeType,
      sizeBytes: parsedSize,
    });

    if (!constraintCheck.valid) {
      setErrorBanner(constraintCheck.reason ?? 'Asset violates validation rules.');
      return;
    }

    const activeChannel =
      selectedChannelId && selectedChannelId !== 'ALL'
        ? selectedChannelId
        : (channelVideos[0]?.channelId ?? 'ch-demo-1');
    const tags = tagsInput
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);

    const payload: CreateMediaAssetInput = {
      channelId: activeChannel,
      ...(initialVideoId ? { videoId: initialVideoId } : {}),
      kind,
      filename: filename.trim(),
      mimeType: mimeType.trim().toLowerCase(),
      sizeBytes: parsedSize,
      tags,
    };

    setIsSubmitting(true);
    try {
      await onCreateAsset?.(payload);

      const cleanSlug = payload.filename.toLowerCase().replace(/[^a-z0-9._-]+/g, '-');
      const createdItem: MediaAssetViewItem = {
        id: `asset-${Date.now()}`,
        channelId: activeChannel,
        ...(payload.videoId ? { videoId: payload.videoId } : {}),
        kind: payload.kind,
        filename: payload.filename,
        mimeType: payload.mimeType,
        sizeBytes: payload.sizeBytes,
        storageKey: `ws/demo-ws/assets/${cleanSlug}`,
        tags: payload.tags,
        createdAt: new Date().toISOString(),
      };

      setAssets((prev) => [createdItem, ...prev]);
      setFilename('');
      setTagsInput('');
      setInitialVideoId('');
      setShowUploadForm(false);
      setStatusMessage(`Registered asset "${createdItem.filename}".`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to register asset');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleAttach = async (asset: MediaAssetViewItem) => {
    const targetVideoId =
      attachSelectionByAsset[asset.id] || asset.videoId || channelVideos[0]?.id;
    if (!targetVideoId) {
      setErrorBanner('Select a target video to attach this asset.');
      return;
    }

    setErrorBanner(null);
    setStatusMessage(null);
    try {
      await onAttachAsset?.(asset.id, targetVideoId);
      setAssets((prev) =>
        prev.map((item) =>
          item.id === asset.id ? { ...item, videoId: targetVideoId } : item,
        ),
      );
      const label = videoTitleLookup.get(targetVideoId) ?? targetVideoId;
      setStatusMessage(`Attached "${asset.filename}" to "${label}".`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to attach asset');
    }
  };

  const handleDelete = async (asset: MediaAssetViewItem) => {
    setErrorBanner(null);
    setStatusMessage(null);
    try {
      await onDeleteAsset?.(asset.id);
      setAssets((prev) => prev.filter((item) => item.id !== asset.id));
      setStatusMessage(`Deleted asset "${asset.filename}".`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to delete asset');
    }
  };

  return (
    <div className="min-h-screen bg-studio-bg-primary text-studio-text-primary">
      <TopNav />

      <main id="main-content" tabIndex={-1} className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center space-x-2 text-xs font-mono uppercase tracking-wider text-studio-accent-cyan">
              <FolderOpen className="w-4 h-4" />
              <span>Media Library &amp; Thumbnails</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">Asset Manager</h1>
            <p className="text-sm text-studio-text-secondary">
              Organize thumbnails, master video exports, SRT captions, B-roll clips, and audio tracks with YouTube validation guardrails.
            </p>
          </div>

          <button
            type="button"
            onClick={() => {
              setShowUploadForm((prev) => !prev);
              setErrorBanner(null);
            }}
            className="inline-flex items-center space-x-2 px-4 py-2 rounded-lg bg-studio-accent-red hover:bg-studio-accent-red-hover text-white text-sm font-semibold shadow-glow-red transition-colors self-start md:self-auto"
          >
            <Plus className="w-4 h-4" />
            <span>Register Asset</span>
          </button>
        </div>

        <section
          aria-label="Storage summary"
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
        >
          <div className="glass-panel rounded-xl p-4 space-y-1">
            <span className="text-xs font-mono uppercase text-studio-text-muted">Total Assets</span>
            <p className="text-2xl font-bold text-studio-text-primary">
              {summary.totalFiles.toLocaleString('en-US')}
            </p>
          </div>
          <div className="glass-panel rounded-xl p-4 space-y-1">
            <span className="text-xs font-mono uppercase text-studio-text-muted flex items-center space-x-1">
              <HardDrive className="w-3.5 h-3.5 text-studio-accent-cyan" />
              <span>Total Storage</span>
            </span>
            <p className="text-2xl font-bold text-studio-accent-cyan">
              {formatAssetBytes(summary.totalBytes)}
            </p>
          </div>
          <div className="glass-panel rounded-xl p-4 space-y-1">
            <span className="text-xs font-mono uppercase text-studio-text-muted">
              Thumbnails Ready
            </span>
            <p className="text-2xl font-bold text-studio-accent-emerald">
              {summary.thumbnailCount.toLocaleString('en-US')}
            </p>
          </div>
          <div className="glass-panel rounded-xl p-4 space-y-1">
            <span className="text-xs font-mono uppercase text-studio-text-muted">
              Video &amp; Captions
            </span>
            <p className="text-2xl font-bold text-studio-accent-amber">
              {summary.videoAndCaptionsCount.toLocaleString('en-US')}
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

        {showUploadForm && (
          <form
            onSubmit={(e) => void handleCreateSubmit(e)}
            aria-label="Register Media Asset Form"
            className="glass-panel rounded-xl p-5 space-y-4 border border-studio-border-medium"
          >
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <h2 className="text-sm font-semibold text-studio-text-primary flex items-center space-x-2">
                <Upload className="w-4 h-4 text-studio-accent-cyan" />
                <span>Register Media Asset</span>
              </h2>
              <label className="text-xs text-studio-accent-cyan cursor-pointer hover:underline">
                <span>Pick Local File Metadata</span>
                <input
                  type="file"
                  aria-label="Pick local file"
                  onChange={handleFilePicked}
                  className="sr-only"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
              <div className="md:col-span-2 space-y-1">
                <label className="text-xs font-medium text-studio-text-secondary block">
                  Asset Kind
                </label>
                <select
                  aria-label="Asset Kind"
                  value={kind}
                  onChange={(e) => handleKindChange(e.target.value as MediaAssetKind)}
                  className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary focus:outline-none focus:border-studio-accent-cyan"
                >
                  {MediaAssetKindEnum.options.map((k) => (
                    <option key={k} value={k}>
                      {k}
                    </option>
                  ))}
                </select>
              </div>

              <div className="md:col-span-3 space-y-1">
                <label className="text-xs font-medium text-studio-text-secondary block">
                  Filename
                </label>
                <input
                  type="text"
                  aria-label="Asset filename"
                  value={filename}
                  onChange={(e) => setFilename(e.target.value)}
                  placeholder="e.g. launch-thumb-v2.png"
                  className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary focus:outline-none focus:border-studio-accent-cyan"
                />
              </div>

              <div className="md:col-span-2 space-y-1">
                <label className="text-xs font-medium text-studio-text-secondary block">
                  MIME Type
                </label>
                <input
                  type="text"
                  aria-label="Asset MIME type"
                  value={mimeType}
                  onChange={(e) => setMimeType(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary focus:outline-none focus:border-studio-accent-cyan"
                />
              </div>

              <div className="md:col-span-2 space-y-1">
                <label className="text-xs font-medium text-studio-text-secondary block">
                  Size (bytes)
                </label>
                <input
                  type="number"
                  aria-label="Asset size bytes"
                  value={sizeBytesInput}
                  onChange={(e) => setSizeBytesInput(e.target.value)}
                  min={1}
                  className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary focus:outline-none focus:border-studio-accent-cyan"
                />
              </div>

              <div className="md:col-span-3 space-y-1">
                <label className="text-xs font-medium text-studio-text-secondary block">
                  Attach to Video (optional)
                </label>
                <select
                  aria-label="Initial target video"
                  value={initialVideoId}
                  onChange={(e) => setInitialVideoId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary focus:outline-none focus:border-studio-accent-cyan"
                >
                  <option value="">Unattached</option>
                  {channelVideos.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.title}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div className="flex-1 space-y-1">
                <label className="text-xs font-medium text-studio-text-secondary block">
                  Tags (comma separated)
                </label>
                <input
                  type="text"
                  aria-label="Asset tags"
                  value={tagsInput}
                  onChange={(e) => setTagsInput(e.target.value)}
                  placeholder="thumbnail, ctr-test, v2"
                  className="w-full px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary focus:outline-none focus:border-studio-accent-cyan"
                />
              </div>

              <button
                type="submit"
                disabled={isSubmitting}
                className="px-4 py-2 rounded-lg bg-studio-accent-cyan text-studio-bg-primary text-sm font-semibold hover:opacity-90 disabled:opacity-50"
              >
                {isSubmitting ? 'Saving...' : 'Save Asset'}
              </button>
            </div>
          </form>
        )}

        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Asset kinds">
            <button
              type="button"
              role="tab"
              aria-selected={kindFilter === 'ALL'}
              onClick={() => setKindFilter('ALL')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                kindFilter === 'ALL'
                  ? 'bg-studio-accent-cyan/15 text-studio-accent-cyan border-studio-accent-cyan/50'
                  : 'bg-studio-surface-2 text-studio-text-secondary border-studio-border-subtle hover:text-studio-text-primary'
              }`}
            >
              All ({summary.totalFiles.toLocaleString('en-US')})
            </button>

            {MediaAssetKindEnum.options.map((k) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={kindFilter === k}
                onClick={() => setKindFilter(k)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                  kindFilter === k
                    ? 'bg-studio-accent-cyan/15 text-studio-accent-cyan border-studio-accent-cyan/50'
                    : 'bg-studio-surface-2 text-studio-text-secondary border-studio-border-subtle hover:text-studio-text-primary'
                }`}
              >
                {KIND_LABELS[k]} ({summary.byKind[k].toLocaleString('en-US')})
              </button>
            ))}
          </div>

          <div className="relative w-full lg:w-72">
            <Search className="w-4 h-4 text-studio-text-muted absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search filename, key, or tag..."
              aria-label="Search assets"
              className="w-full pl-9 pr-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-sm text-studio-text-primary placeholder:text-studio-text-muted focus:outline-none focus:border-studio-accent-cyan"
            />
          </div>
        </div>

        {visibleAssets.length === 0 ? (
          <div className="glass-panel rounded-xl p-10 text-center space-y-2">
            <p className="text-sm font-semibold text-studio-text-primary">
              No media assets match your filter
            </p>
            <p className="text-xs text-studio-text-secondary">
              Register a thumbnail, video file, or caption track using the button above.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {visibleAssets.map((asset) => {
              const attachedVideoTitle = asset.videoId
                ? videoTitleLookup.get(asset.videoId) ?? asset.videoId
                : null;
              const selectedTarget =
                attachSelectionByAsset[asset.id] || asset.videoId || channelVideos[0]?.id || '';

              return (
                <article
                  key={asset.id}
                  aria-label={`Asset ${asset.filename}`}
                  className="glass-panel rounded-xl p-4 flex flex-col justify-between gap-4 border border-studio-border-subtle"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center space-x-2 min-w-0">
                        {getKindIcon(asset.kind)}
                        <span className="text-xs font-mono uppercase px-2 py-0.5 rounded bg-studio-surface-2 text-studio-text-secondary border border-studio-border-subtle">
                          {asset.kind}
                        </span>
                      </div>
                      <span className="text-xs font-mono text-studio-text-muted shrink-0">
                        {formatAssetBytes(asset.sizeBytes)}
                      </span>
                    </div>

                    <div className="space-y-1">
                      <h3 className="text-sm font-semibold text-studio-text-primary truncate">
                        {asset.filename}
                      </h3>
                      <p className="text-xs font-mono text-studio-text-muted truncate">
                        {asset.storageKey}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-studio-text-secondary">
                      <span className="px-2 py-0.5 rounded bg-studio-surface-2">
                        {asset.mimeType}
                      </span>
                      {asset.width && asset.height && (
                        <span className="px-2 py-0.5 rounded bg-studio-surface-2 font-mono">
                          {asset.width.toLocaleString('en-US')}x
                          {asset.height.toLocaleString('en-US')}
                        </span>
                      )}
                      {asset.durationSeconds !== undefined && (
                        <span className="px-2 py-0.5 rounded bg-studio-surface-2 font-mono">
                          {asset.durationSeconds.toLocaleString('en-US')}s
                        </span>
                      )}
                    </div>

                    {asset.tags.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {asset.tags.map((tag) => (
                          <span
                            key={tag}
                            className="text-[11px] px-2 py-0.5 rounded-full bg-studio-accent-cyan/10 text-studio-accent-cyan"
                          >
                            #{tag}
                          </span>
                        ))}
                      </div>
                    )}

                    <div className="text-xs">
                      {attachedVideoTitle ? (
                        <span className="text-studio-accent-emerald font-medium">
                          Linked to: {attachedVideoTitle}
                        </span>
                      ) : (
                        <span className="text-studio-text-muted">Not linked to a video yet</span>
                      )}
                    </div>
                  </div>

                  <div className="pt-3 border-t border-studio-border-subtle space-y-2">
                    <div className="flex items-center gap-2">
                      <select
                        aria-label={`Target video for ${asset.filename}`}
                        value={selectedTarget}
                        onChange={(e) =>
                          setAttachSelectionByAsset((prev) => ({
                            ...prev,
                            [asset.id]: e.target.value,
                          }))
                        }
                        className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-studio-surface-2 border border-studio-border-medium text-xs text-studio-text-primary focus:outline-none focus:border-studio-accent-cyan"
                      >
                        {channelVideos.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.title}
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        onClick={() => void handleAttach(asset)}
                        className="inline-flex items-center space-x-1 px-2.5 py-1.5 rounded-lg bg-studio-surface-2 hover:bg-studio-accent-cyan/15 text-xs font-semibold text-studio-accent-cyan border border-studio-border-medium shrink-0"
                      >
                        <Link2 className="w-3.5 h-3.5" />
                        <span>Attach</span>
                      </button>

                      <button
                        type="button"
                        aria-label={`Delete ${asset.filename}`}
                        onClick={() => void handleDelete(asset)}
                        className="p-1.5 rounded-lg bg-studio-surface-2 hover:bg-studio-accent-red/15 text-studio-text-muted hover:text-studio-accent-red border border-studio-border-medium shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
};
