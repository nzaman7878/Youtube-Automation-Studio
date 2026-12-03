import { describe, it, expect } from 'vitest';
import { AgentType, VideoPipelineStatus } from '@yt-studio/shared';
import {
  AgentRegistry,
  DeterministicMockLlmProvider,
  LlmClientRouter,
  WorkspaceScopedCheckpointer,
  defaultAgentRegistry,
} from '../index.js';

describe('Phase 51: Agent framework (LangGraph) setup (@yt-studio/agents)', () => {
  it('registers builtin LangGraph workflows for all AgentTypes', () => {
    const defs = defaultAgentRegistry.listDefinitions();
    expect(defs).toHaveLength(Object.values(AgentType).length);
    expect(new Set(defs.map((d) => d.agentType))).toEqual(
      new Set(Object.values(AgentType)),
    );
  });

  it('executes StateGraph self-repair loop, accumulates token/cost reducers, and isolates checkpoints per workspace', async () => {
    let callCount = 0;
    const mockOpenAi = new DeterministicMockLlmProvider({
      provider: 'openai',
      responder: async (req) => {
        callCount += 1;
        if (callCount === 1) {
          // Intentionally omit required ThumbnailBriefSchema fields on attempt 1
          return {
            content: JSON.stringify({ concept: 'Incomplete draft' }),
            tokenUsage: {
              promptTokens: 200,
              completionTokens: 50,
              totalTokens: 250,
            },
          };
        }

        // Attempt 2 receives validation error context from StateGraph conditional edge
        const lastMsg = req.messages[req.messages.length - 1]?.content ?? '';
        expect(lastMsg).toContain('failed schema validation');

        return {
          content: JSON.stringify({
            concept: 'Split comparison of slow vs fast render',
            focalPoints: ['Creator face shocked', 'Glowing timer'],
            compositionLayout: 'Rule of thirds vertical split',
            colorPalette: ['#00F2FE', '#0F172A'],
            typographyBrief: {
              headline: '10X FASTER BUILD',
              fontStyle: 'Bold Geometric Sans',
              placement: 'Top-left high contrast',
            },
            visualCues: ['Arrow pointing to 0.4s timer'],
            emotionalHook: 'Speed & relief',
          }),
          tokenUsage: {
            promptTokens: 300,
            completionTokens: 150,
            totalTokens: 450,
          },
        };
      },
    });

    const router = new LlmClientRouter({
      defaultProvider: 'openai',
      adapters: { openai: mockOpenAi },
    });
    const checkpointer = new WorkspaceScopedCheckpointer();
    const registry = new AgentRegistry(true);

    const result = await registry.execute(
      AgentType.THUMBNAIL_BRIEF,
      {
        workspaceId: 'ws-alpha',
        channelId: 'ch-1',
        videoId: 'vid-1',
        threadId: 'thread-thumb-1',
        stage: VideoPipelineStatus.ASSET_PREPARATION,
        input: {
          videoTitle: 'Speed Up TypeScript Builds',
          emotionalHook: 'awe',
        },
      },
      {
        llmRouter: router,
        checkpointer,
      },
    );

    expect(callCount).toBe(2);
    expect(result.status).toBe('COMPLETED');
    expect(result.output?.['concept']).toBe('Split comparison of slow vs fast render');
    // TokenUsage & cost reducers accumulated both invoke_llm attempts (250 + 450 = 700)
    expect(result.tokenUsage).toEqual({
      promptTokens: 500,
      completionTokens: 200,
      totalTokens: 700,
    });
    expect(result.costUsd).toBeGreaterThan(0);

    // Step traces show repair transition: prepare -> invoke -> validate(FAILED) -> invoke -> validate(COMPLETED)
    expect(result.stepTraces.map((t) => `${t.node}:${t.status}`)).toEqual([
      'prepare_prompt:COMPLETED',
      'invoke_llm:COMPLETED',
      'validate_output:FAILED',
      'invoke_llm:COMPLETED',
      'validate_output:COMPLETED',
    ]);

    // Checkpointer saved state under workspace-prefixed thread and isolated other workspaces
    const wsAlphaSnap = await checkpointer.getLatestCheckpoint('ws-alpha', 'thread-thumb-1');
    const wsBetaSnap = await checkpointer.getLatestCheckpoint('ws-beta', 'thread-thumb-1');
    expect(wsAlphaSnap).toBeDefined();
    expect(wsBetaSnap).toBeUndefined();
  });
});
