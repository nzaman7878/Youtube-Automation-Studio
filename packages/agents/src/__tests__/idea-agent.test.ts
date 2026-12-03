import { describe, it, expect } from 'vitest';
import { AgentType } from '@yt-studio/shared';
import {
  AgentRegistry,
  DeterministicMockLlmProvider,
  LlmClientRouter,
  buildIdeaPromptVariables,
  computeIdeaCompositeCtrScore,
} from '../index.js';

describe('Phase 53: Idea generation agent (@yt-studio/agents)', () => {
  it('computes weighted CTR composite scores and formats idea prompt variables', () => {
    // 90*0.45 + 80*0.35 + 70*0.20 = 40.5 + 28 + 14 = 82.5 -> 83
    expect(
      computeIdeaCompositeCtrScore({
        curiosityScore: 90,
        demandScore: 80,
        noveltyScore: 70,
      }),
    ).toBe(83);

    const vars = buildIdeaPromptVariables({
      topic: 'LangGraph Multi-Agent Systems',
      brandVoice: 'crisp engineering breakdowns',
      targetAudience: 'Staff Engineers',
      preferredFormat: 'LONG_FORM',
      count: 3,
      researchContext: 'High demand for production error recovery patterns',
      recentVideoTitles: ['LangChain v0.3 Intro'],
    });

    expect(vars['topic']).toContain('LangGraph Multi-Agent Systems');
    expect(vars['topic']).toContain('Audience: Staff Engineers');
    expect(vars['topic']).toContain('Format focus: LONG_FORM');
    expect(vars['topic']).toContain('Avoid repeating uploads: LangChain v0.3 Intro');
    expect(vars['brandVoice']).toBe('crisp engineering breakdowns');
  });

  it('sorts candidates descending by computed CTR score, picks top recommendation, and retries invalid outputs', async () => {
    let attempts = 0;
    const geminiMock = new DeterministicMockLlmProvider({
      provider: 'gemini',
      responder: async () => {
        attempts += 1;
        if (attempts === 1) {
          // Empty candidates -> triggers LangGraph validation repair
          return {
            content: JSON.stringify({ topic: 'Docker', candidates: [] }),
            tokenUsage: { promptTokens: 120, completionTokens: 20, totalTokens: 140 },
          };
        }
        return {
          content: JSON.stringify({
            candidates: [
              {
                titleHook: 'Basic Docker Commands',
                premise: 'Overview of common commands',
                targetFormat: 'LONG_FORM',
                curiosityScore: 55,
                demandScore: 70,
                noveltyScore: 40,
                rationale: 'Evergreen beginner traffic',
              },
              {
                titleHook: 'Why Your Containers OOM-Kill Silently',
                premise: 'Debug cgroup v2 limits & node heap caps',
                targetFormat: 'LONG_FORM',
                curiosityScore: 94,
                demandScore: 86,
                noveltyScore: 88,
                rationale: 'High pain-point curiosity + search demand',
                suggestedKeywords: ['docker oom killed', 'node container memory'],
              },
            ],
          }),
          tokenUsage: { promptTokens: 250, completionTokens: 150, totalTokens: 400 },
        };
      },
    });

    const router = new LlmClientRouter({
      defaultProvider: 'gemini',
      adapters: { gemini: geminiMock },
    });
    const registry = new AgentRegistry(true);

    const res = await registry.execute(
      AgentType.IDEA,
      {
        workspaceId: 'ws-idea-1',
        threadId: 'idea-thread-1',
        input: { topic: 'Docker Production Failures' },
      },
      { llmRouter: router },
    );

    expect(attempts).toBe(2);
    expect(res.status).toBe('COMPLETED');
    const candidates = res.output?.['candidates'] as Array<Record<string, unknown>>;
    expect(candidates).toHaveLength(2);
    // Highest weighted CTR candidate sorted first and flagged recommended=true
    expect(candidates[0]?.['titleHook']).toBe('Why Your Containers OOM-Kill Silently');
    expect(candidates[0]?.['ctrPotentialScore']).toBe(90); // 94*0.45 + 86*0.35 + 88*0.2 = 90
    expect(candidates[0]?.['recommended']).toBe(true);
    expect(candidates[1]?.['recommended']).toBe(false);
    expect(res.output?.['topPickTitle']).toBe('Why Your Containers OOM-Kill Silently');
  });
});
