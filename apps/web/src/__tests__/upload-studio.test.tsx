import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { PrivacyStatus, YOUTUBE_THUMBNAIL_MAX_BYTES } from '@yt-studio/shared';
import { AppRoutes } from '../App';
import {
  DEFAULT_UPLOAD_DRAFTS,
  DEFAULT_UPLOAD_SESSIONS,
  UploadStudioPage,
} from '../pages/UploadStudioPage';
import { useChannelStore } from '../stores/channel.store';

describe('Phase 81: Upload Studio UI (/upload)', () => {
  beforeEach(() => {
    useChannelStore.getState().resetChannels();
  });

  it('renders /upload route, loads pipeline drafts, and validates video file + title limits', async () => {
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={['/upload']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    expect(
      screen.getByRole('heading', { level: 1, name: /Upload Studio/i }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Pre-Flight Readiness Checklist')).toBeInTheDocument();

    // Load metadata from a pipeline draft
    await user.selectOptions(screen.getByLabelText('Load pipeline draft'), 'vid-kanban-2');
    expect(screen.getByLabelText('Video title')).toHaveValue(
      'YouTube Quota Circuit Breaker Architecture',
    );

    // Block invalid MIME type
    const mimeInput = screen.getByLabelText('Video MIME type');
    await user.clear(mimeInput);
    await user.type(mimeInput, 'text/plain');
    await user.click(screen.getByRole('button', { name: /Initiate & Start Upload/i }));

    expect(screen.getByRole('alert')).toHaveTextContent(/video\//i);

    // Restore valid video MIME and enforce 100-char title limit
    await user.clear(mimeInput);
    await user.type(mimeInput, 'video/mp4');
    const titleInput = screen.getByLabelText('Video title');
    await user.clear(titleInput);
    await user.type(titleInput, 'A'.repeat(105));
    await user.click(screen.getByRole('button', { name: /Initiate & Start Upload/i }));

    expect(screen.getByRole('alert')).toHaveTextContent(/100 characters/i);
  });

  it('initiates resumable session, uploads chunks to completion, pauses/resumes, enforces thumbnail 2 MiB limit, and schedules publish', async () => {
    const user = userEvent.setup();
    const onInitiateUpload = vi.fn(async () => ({
      videoId: 'vid-new-81',
      chunkSizeBytes: 8 * 1024 * 1024,
      uploadedBytes: 0,
    }));
    const onUploadChunk = vi
      .fn()
      .mockResolvedValueOnce({
        uploadedBytes: 8 * 1024 * 1024,
        completed: false,
      })
      .mockResolvedValueOnce({
        uploadedBytes: 16 * 1024 * 1024,
        completed: true,
        youtubeVideoId: 'yt81_done',
      });
    const onAttachThumbnail = vi.fn(async () => undefined);
    const onScheduleOrPublish = vi.fn(async () => undefined);

    render(
      <MemoryRouter initialEntries={['/upload']}>
        <UploadStudioPage
          initialSessions={DEFAULT_UPLOAD_SESSIONS}
          draftVideos={DEFAULT_UPLOAD_DRAFTS}
          onInitiateUpload={onInitiateUpload}
          onUploadChunk={onUploadChunk}
          onAttachThumbnail={onAttachThumbnail}
          onScheduleOrPublish={onScheduleOrPublish}
        />
      </MemoryRouter>,
    );

    await user.type(screen.getByLabelText('Video title'), 'Resumable Upload Release v1');
    await user.click(screen.getByRole('button', { name: /Initiate & Start Upload/i }));

    expect(onInitiateUpload).toHaveBeenCalledWith(
      expect.objectContaining({
        channelId: 'ch-demo-1',
        title: 'Resumable Upload Release v1',
        mimeType: 'video/mp4',
        totalBytes: 16 * 1024 * 1024,
      }),
    );

    expect(screen.getByRole('progressbar', { name: 'Upload progress' })).toHaveAttribute(
      'aria-valuenow',
      '0',
    );

    // Pause and resume upload
    await user.click(screen.getByRole('button', { name: /Pause upload/i }));
    expect(screen.getByRole('button', { name: /Upload Next Chunk/i })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: /Resume upload/i }));
    expect(screen.getByRole('button', { name: /Upload Next Chunk/i })).toBeEnabled();

    // Upload 2 chunks (8 MiB -> 16 MiB)
    await user.click(screen.getByRole('button', { name: /Upload Next Chunk/i }));
    expect(screen.getByRole('progressbar', { name: 'Upload progress' })).toHaveAttribute(
      'aria-valuenow',
      '50',
    );

    await user.click(screen.getByRole('button', { name: /Upload Next Chunk/i }));
    expect(screen.getByRole('progressbar', { name: 'Upload progress' })).toHaveAttribute(
      'aria-valuenow',
      '100',
    );
    expect(screen.getByLabelText('Active Upload Session')).toHaveTextContent('yt81_done');
    expect(screen.getByLabelText('Active Upload Session')).toHaveTextContent('COMPLETED');

    // Thumbnail 2 MiB guardrail check -> valid attachment
    await user.type(screen.getByLabelText('Thumbnail filename'), 'launch-cover.png');
    const thumbSizeInput = screen.getByLabelText('Thumbnail size bytes');
    await user.clear(thumbSizeInput);
    await user.type(thumbSizeInput, String(YOUTUBE_THUMBNAIL_MAX_BYTES + 1));
    await user.click(screen.getByRole('button', { name: /Attach Thumbnail to Session/i }));

    expect(screen.getByRole('alert')).toHaveTextContent(/2 MiB YouTube limit/i);
    expect(onAttachThumbnail).not.toHaveBeenCalled();

    await user.clear(thumbSizeInput);
    await user.type(thumbSizeInput, '640000');
    await user.click(screen.getByRole('button', { name: /Attach Thumbnail to Session/i }));

    expect(onAttachThumbnail).toHaveBeenCalledWith({
      videoId: 'vid-new-81',
      filename: 'launch-cover.png',
      mimeType: 'image/png',
      sizeBytes: 640000,
    });

    // Schedule publish
    await user.selectOptions(screen.getByLabelText('Release mode'), 'SCHEDULE');
    await user.type(
      screen.getByLabelText('Scheduled publish time'),
      '2027-06-01T15:00:00.000Z',
    );
    await user.click(screen.getByRole('button', { name: /Apply Release Settings/i }));

    expect(onScheduleOrPublish).toHaveBeenCalledWith({
      videoId: 'vid-new-81',
      mode: 'SCHEDULE',
      privacyStatus: PrivacyStatus.PRIVATE,
      scheduledPublishTime: '2027-06-01T15:00:00.000Z',
    });
  });
});
