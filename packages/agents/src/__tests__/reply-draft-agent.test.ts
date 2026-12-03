import { describe, it, expect } from 'vitest';
import { AgentType, CommentCategory, ModerationStatus } from '@yt-studio/shared';
import {
  AgentRegistry,
  DeterministicMockLlmProvider,
  LlmClientRouter,
  buildReplyDraftPromptVariables,
  trimReplyWithinLimit,
} from '../index.js';

describe('Phase 59: Reply drafting agent (@yt-studio/agents)', () => {
  it('trims replies within 500 chars at word boundaries and formats reply_draft prompt variables', () => {
    const veryLong = Array.from({ length: 120 }, () => 'pgbouncer').join(' ');
    const trimmed = trimReplyWithinLimit(veryLong, 500);
    expect(trimmed.length).toBeLessThanOrEqual(500);
    expect(trimmed.endsWith('pgbouncer')).toBe(true);

    const vars = buildReplyDraftPromptVariables({
      videoTitle: 'Postgres Connection Pooling',
      authorName: 'Devon',
      commentText: 'Does transaction mode work with advisory locks?',
      commentCategory: CommentCategory.QUESTION,
      preferredTone: 'TECHNICAL',
      brandVoice: 'concise SRE mentor',
      channelName: 'Backend Architecture',
      ctaPrompt: 'Point to the GitHub repo checklist',
      followUpLink: 'https://example.com/pgbouncer',
    });

    expect(vars['videoTitle']).toBe('Postgres Connection Pooling');
    expect(vars['authorName']).toBe('Devon');
    expect(vars['replyContext']).toContain('Preferred tone: TECHNICAL');
    expect(vars['replyContext']).toContain('Reference link: https://example.com/pgbouncer');
  });

  it('repairs empty reply variants, prioritizes preferredTone, caps <=500 chars, and flags critique safety notes', async () => {
    let attempts = 0;
    const anthropicMock = new DeterministicMockLlmProvider({
      provider: 'anthropic',
      responder: async () => {
        attempts += 1;
        if (attempts === 1) {
          // Empty variants -> triggers LangGraph repair retry
          return {
            content: JSON.stringify({ draftVariants: [] }),
            tokenUsage: { promptTokens: 90, completionTokens: 20, totalTokens: 110 },
          };
        }

        const longTechCopy = `Fair feedback! For session-level advisory locks, keep a dedicated session-mode pool URL alongside your main transaction-mode DSN. ${'Extra practical explanation note. '.repeat(25)}`;

        return {
          content: JSON.stringify({
            commentCategory: 'CRITIQUE',
            draftVariants: [
              {
                replyText: 'Thanks for flagging that edge case — really appreciate the thoughtful review!',
                tone: 'WARM',
                includesCta: false,
              },
              {
                replyText: longTechCopy,
                tone: 'TECHNICAL',
                includesCta: true,
                rationale: 'Directly answers session vs transaction lock lifecycle safely',
              },
            ],
          }),
          tokenUsage: { promptTokens: 180, completionTokens: 130, totalTokens: 310 },
        };
      },
    });

    const router = new LlmClientRouter({
      defaultProvider: 'anthropic',
      adapters: { anthropic: anthropicMock },
    });
    const registry = new AgentRegistry(true);

    const res = await registry.execute(
      AgentType.REPLY_DRAFTING,
      {
        workspaceId: 'ws-reply-59',
        threadId: 'reply-thread-59',
        input: {
          videoTitle: 'PgBouncer Transaction Mode',
          commentText: 'You skipped warning viewers that pg_advisory_lock breaks in transaction mode!',
          commentCategory: CommentCategory.CRITIQUE,
          preferredTone: 'TECHNICAL',
        },
      },
      { llmRouter: router },
    );

    expect(attempts).toBe(2);
    expect(res.status).toBe('COMPLETED');

    const out = res.output as Record<string, unknown>;
    expect(out['commentCategory']).toBe(CommentCategory.CRITIQUE);
    expect(out['moderationStatus']).toBe(ModerationStatus.PENDING_APPROVAL);
    expect(out['requiresApproval']).toBe(true);
    expect(String(out['recommendedReply']).length).toBeLessThanOrEqual(500);
    expect(String(out['recommendedReply'])).toContain('session-mode pool URL');

    const variants = out['draftVariants'] as Array<Record<string, unknown>>;
    expect(variants).toHaveLength(2);
    expect(variants[0]?.['recommended']).toBe(false);
    expect(variants[1]?.['recommended']).toBe(true);
    expect((out['safetyNotes'] as string[]).join(' ')).toContain('de-escalation');

    const failed = await registry.execute(
      AgentType.REPLY_DRAFTING,
      {
        workspaceId: 'ws-reply-59',
        threadId: 'reply-missing-59',
        input: {},
      },
      { llmRouter: router },
    );
    expect(failed.status).toBe('FAILED');
    expect(failed.errorMessage).toContain('Missing required prompt variable');
  });
});
