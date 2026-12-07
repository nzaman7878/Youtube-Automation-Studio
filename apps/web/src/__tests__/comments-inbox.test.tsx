import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../App';
import {
  CommentsInboxPage,
  DEFAULT_DEMO_COMMENTS,
} from '../pages/CommentsInboxPage';
import { useChannelStore } from '../stores/channel.store';

describe('Phase 83: Comment Inbox & Moderation Queue UI (/comments)', () => {
  beforeEach(() => {
    useChannelStore.getState().resetChannels();
  });

  it('renders /comments route, filters by status/category/search and TopNav ChannelSwitcher', async () => {
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={['/comments']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    expect(
      screen.getByRole('heading', {
        level: 1,
        name: /Comment Inbox & Moderation Queue/i,
      }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Comment Inbox Summary')).toHaveTextContent(
      'Pending Review',
    );
    expect(
      screen.getByRole('article', { name: 'Comment from @alex_dev' }),
    ).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Filter comment category'), 'SPAM');
    expect(
      screen.getByRole('article', { name: 'Comment from @free_crypto_bot' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('article', { name: 'Comment from @alex_dev' }),
    ).not.toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Filter comment category'), 'ALL');
    await user.type(screen.getByLabelText('Search comments'), 'hmac');
    expect(
      screen.getByRole('article', { name: 'Comment from @sec_ops_sam' }),
    ).toBeInTheDocument();

    await user.clear(screen.getByLabelText('Search comments'));
    await user.click(screen.getByRole('button', { name: 'Global Channel Switcher' }));
    await user.click(screen.getByRole('option', { name: /Creator Lab Shorts/i }));
    expect(
      screen.getByRole('article', { name: 'Comment from @sec_ops_sam' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('article', { name: 'Comment from @alex_dev' }),
    ).not.toBeInTheDocument();
  });

  it('approves, drafts AI reply, publishes reply, and blocks replying to rejected comments', async () => {
    const user = userEvent.setup();
    const onModerateComment = vi.fn(async () => undefined);
    const onSaveOrPublishReply = vi.fn(async () => undefined);
    const onAiDraftReply = vi.fn(
      async () => 'Atomic Redis Lua evaluates and increments quota in a single round-trip!',
    );

    render(
      <MemoryRouter initialEntries={['/comments']}>
        <CommentsInboxPage
          initialComments={DEFAULT_DEMO_COMMENTS}
          onModerateComment={onModerateComment}
          onSaveOrPublishReply={onSaveOrPublishReply}
          onAiDraftReply={onAiDraftReply}
        />
      </MemoryRouter>,
    );

    // Approve first selected comment (@alex_dev)
    await user.click(screen.getByRole('button', { name: /Approve Comment/i }));
    expect(onModerateComment).toHaveBeenCalledWith('cmt-1', { decision: 'APPROVE' });

    // Generate AI reply draft and publish it
    await user.click(screen.getByRole('button', { name: /AI Draft Reply/i }));
    expect(onAiDraftReply).toHaveBeenCalled();
    expect(screen.getByLabelText('Comment reply text')).toHaveValue(
      'Atomic Redis Lua evaluates and increments quota in a single round-trip!',
    );

    await user.click(screen.getByRole('button', { name: /Publish Reply/i }));
    expect(onSaveOrPublishReply).toHaveBeenCalledWith('cmt-1', {
      replyText:
        'Atomic Redis Lua evaluates and increments quota in a single round-trip!',
      publishNow: true,
      generatedByAgent: 'human',
    });

    // Reject spam comment (@free_crypto_bot) and verify reply is blocked
    await user.click(
      screen.getByRole('article', { name: 'Comment from @free_crypto_bot' }),
    );
    await user.click(screen.getByRole('button', { name: /Reject \/ Hide/i }));
    expect(onModerateComment).toHaveBeenCalledWith('cmt-4', { decision: 'REJECT' });

    await user.type(screen.getByLabelText('Comment reply text'), 'Test blocked');
    await user.click(screen.getByRole('button', { name: /Publish Reply/i }));
    expect(screen.getByRole('alert')).toHaveTextContent(/rejected comment/i);
  });
});
