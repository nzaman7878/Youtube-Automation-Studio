import { describe, it, expect } from 'vitest';
import { AgentType } from '@yt-studio/shared';
import {
  AgentRegistry,
  DeterministicMockLlmProvider,
  LlmClientRouter,
  validateAgentEditedOutput,
} from '../index.js';

describe('Phase 62: Human-in-the-loop approval gates (@yt-studio/agents)', () => {
  it('pauses at LangGraph approval_gate when requireApproval=true and injects revisionInstructions', async () => {
    const capturedPrompts: string[] = [];
    const openaiMock = new DeterministicMockLlmProvider({
      provider: 'openai',
      responder: async (req) => {
        capturedPrompts.push(req.messages[0]?.content ?? '');
        return {
          content: JSON.stringify({
            titleVariants: [
              {
                title: 'Zero-Downtime Postgres Upgrades',
                angle: 'SEARCH',
                ctrScore: 88,
              },
            ],
            description:
              'Complete step-by-step guide to upgrading PostgreSQL majors safely using logical replication.',
            tags: ['postgres', 'logical replication'],
          }),
          tokenUsage: { promptTokens: 130, completionTokens: 70, totalTokens: 200 },
        };
      },
    });

    const router = new LlmClientRouter({
      defaultProvider: 'openai',
      adapters: { openai: openaiMock },
    });
    const registry = new AgentRegistry(true);

    const gated = await registry.execute(
      AgentType.SEO,
      {
        workspaceId: 'ws-hitl-62',
        threadId: 'hitl-thread-62',
        requireApproval: true,
        input: {
          videoTitle: 'Zero-Downtime Postgres Upgrades',
          primaryKeyword: 'postgres upgrade',
          summary: 'Logical replication walkthrough',
          revisionInstructions: 'Keep the recommended title strictly under 55 characters.',
        },
      },
      { llmRouter: router },
    );

    expect(gated.status).toBe('AWAITING_APPROVAL');
    expect(gated.output?.['recommendedTitle']).toBe('Zero-Downtime Postgres Upgrades');
    expect(gated.stepTraces.some((t) => t.node === 'approval_gate' && t.status === 'COMPLETED')).toBe(
      true,
    );
    expect(capturedPrompts[0]).toContain(
      'Human Reviewer Revision Instructions: Keep the recommended title strictly under 55 characters.',
    );
  });

  it('validates human-edited approval payloads against the agent outputSchema', () => {
    const registry = new AgentRegistry(true);
    const seoDef = registry.get(AgentType.SEO)!;

    const ok = validateAgentEditedOutput(seoDef, {
      primaryKeyword: 'postgres upgrade',
      titleVariants: [
        {
          title: 'Fast Zero-Downtime Postgres Upgrades',
          angle: 'HOW_TO',
          characterCount: 36,
          ctrScore: 91,
          recommended: true,
        },
      ],
      recommendedTitle: 'Fast Zero-Downtime Postgres Upgrades',
      description: 'Updated description approved by human editor with exact steps and chapters.',
      tags: ['postgres', 'migration'],
      chapters: [],
      hashtags: ['#Postgres'],
    });
    expect(ok.valid).toBe(true);

    const invalid = validateAgentEditedOutput(seoDef, {
      primaryKeyword: 'postgres upgrade',
      titleVariants: [],
      recommendedTitle: 'A',
      description: 'short',
      tags: [],
    });
    expect(invalid.valid).toBe(false);
    if (!invalid.valid) {
      expect(invalid.error).toContain('titleVariants');
    }
  });
});
