import { describe, it, expect } from 'vitest';
import { AgentType, CommentCategory, ModerationStatus } from '@yt-studio/shared';
import {
  AgentRegistry,
  DeterministicMockLlmProvider,
  LlmClientRouter,
  detectCommentRiskSignals,
  normalizeModerationCategory,
  resolveModerationPolicy,
} from '../index.js';

describe('Phase 58: Moderation agent (comment classification) (@yt-studio/agents)', () => {
  it('detects deterministic comment risk signals, maps category synonyms, and applies moderation policies', () => {
    expect(
      detectCommentRiskSignals(
        'WHATSAPP ME NOW FOR GUARANTEED PROFIT AT https://bit.ly/free-money-crypto',
      ),
    ).toEqual(['external_url', 'promo_solicitation', 'all_caps_shouting']);

    expect(normalizeModerationCategory('toxic')).toBe(CommentCategory.ABUSE);
    expect(normalizeModerationCategory('Feature Request')).toBe(CommentCategory.IDEA);
    expect(normalizeModerationCategory('scam')).toBe(CommentCategory.SPAM);
    expect(normalizeModerationCategory('Praise')).toBe(CommentCategory.PRAISE);
    expect(normalizeModerationCategory('unknown_label')).toBeUndefined();

    const highConfSpam = resolveModerationPolicy({
      category: CommentCategory.SPAM,
      confidence: 0.94,
      autoRejectSpamThreshold: 0.85,
    });
    expect(highConfSpam).toEqual({
      suggestedAction: 'REJECT_SPAM',
      moderationStatus: ModerationStatus.REJECTED,
      requiresHumanReview: false,
    });

    const lowConfSpam = resolveModerationPolicy({
      category: CommentCategory.SPAM,
      confidence: 0.65,
      autoRejectSpamThreshold: 0.85,
    });
    expect(lowConfSpam.suggestedAction).toBe('HOLD_FOR_REVIEW');
    expect(lowConfSpam.moderationStatus).toBe(ModerationStatus.PENDING_APPROVAL);
    expect(lowConfSpam.requiresHumanReview).toBe(true);
  });

  it('repairs incomplete responses, maps TOXIC -> ABUSE while stripping unsafe replies, and enforces required variables', async () => {
    let attempts = 0;
    const geminiMock = new DeterministicMockLlmProvider({
      provider: 'gemini',
      responder: async () => {
        attempts += 1;
        if (attempts === 1) {
          // Missing required numeric confidence -> triggers LangGraph repair retry
          return {
            content: JSON.stringify({ category: 'TOXIC' }),
            tokenUsage: { promptTokens: 80, completionTokens: 15, totalTokens: 95 },
          };
        }

        return {
          content: JSON.stringify({
            category: 'TOXIC',
            confidence: 0.91,
            sentimentScore: -0.92,
            suggestedAction: 'REPLY',
            draftReply: 'Thanks for watching!',
            reasoning: 'Harassment with suspicious solicitation link',
          }),
          tokenUsage: { promptTokens: 150, completionTokens: 70, totalTokens: 220 },
        };
      },
    });

    const router = new LlmClientRouter({
      defaultProvider: 'gemini',
      adapters: { gemini: geminiMock },
    });
    const registry = new AgentRegistry(true);

    const res = await registry.execute(
      AgentType.MODERATION,
      {
        workspaceId: 'ws-mod-58',
        threadId: 'mod-thread-58',
        input: {
          videoTitle: 'PgBouncer Setup Guide',
          commentText: 'Stupid tutorial DM me on telegram at https://t.me/fakebot',
          authorName: 'SpamBot99',
        },
      },
      { llmRouter: router },
    );

    expect(attempts).toBe(2);
    expect(res.status).toBe('COMPLETED');
    const out = res.output as Record<string, unknown>;
    expect(out['category']).toBe(CommentCategory.ABUSE);
    expect(out['suggestedAction']).toBe('HIDE');
    expect(out['moderationStatus']).toBe(ModerationStatus.REJECTED);
    expect(out['requiresHumanReview']).toBe(true);
    expect(out['draftReply']).toBeUndefined();
    expect(out['riskFlags']).toContain('external_url');
    expect(out['riskFlags']).toContain('promo_solicitation');

    const failed = await registry.execute(
      AgentType.MODERATION,
      {
        workspaceId: 'ws-mod-58',
        threadId: 'mod-missing-58',
        input: {},
      },
      { llmRouter: router },
    );
    expect(failed.status).toBe('FAILED');
    expect(failed.errorMessage).toContain('Missing required prompt variable');
  });
});
