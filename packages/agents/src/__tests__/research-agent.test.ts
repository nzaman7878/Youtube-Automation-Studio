import { describe, it, expect } from 'vitest';
import { AgentType } from '@yt-studio/shared';
import {
  AgentRegistry,
  DeterministicMockLlmProvider,
  LlmClientRouter,
  buildResearchPromptVariables,
} from '../index.js';

describe('Phase 52: Research agent (@yt-studio/agents)', () => {
  it('builds structured research prompt variables from handles, keywords, and recent uploads', () => {
    const vars = buildResearchPromptVariables({
      channelName: 'DevOps Creator',
      niche: 'Kubernetes on bare metal',
      audience: 'senior backend engineers',
      regionCode: 'gb',
      competitorHandles: ['@homelabpro', '@k8sdaily'],
      seedKeywords: ['k3s cluster', 'talos linux'],
      recentVideoTitles: ['Docker Swarm in 2026', 'Nginx vs Caddy Benchmarks'],
    });

    expect(vars['channelName']).toBe('DevOps Creator');
    expect(vars['niche']).toBe('Kubernetes on bare metal');
    expect(vars['audience']).toBe('senior backend engineers');
    expect(vars['competitorSummary']).toContain('@homelabpro, @k8sdaily');
    expect(vars['competitorSummary']).toContain('k3s cluster, talos linux');
    expect(vars['competitorSummary']).toContain('Docker Swarm in 2026');
    expect(vars['competitorSummary']).toContain('Region focus: GB');
  });

  it('validates and repairs LLM research output against ResearchAgentOutputSchema', async () => {
    let attempt = 0;
    const geminiMock = new DeterministicMockLlmProvider({
      provider: 'gemini',
      responder: async () => {
        attempt += 1;
        if (attempt === 1) {
          // Omit required searchKeywords -> triggers self-repair edge
          return {
            content: JSON.stringify({
              trendingAngles: ['Talos Linux Production Walkthrough'],
              searchKeywords: [],
            }),
            tokenUsage: { promptTokens: 200, completionTokens: 60, totalTokens: 260 },
          };
        }

        // Return normalized strings & structured competitor gaps
        return {
          content: JSON.stringify({
            executiveSummary:
              'Strong viewer appetite for immutable Linux OS clusters over manual kubeadm installs.',
            trendingAngles: [
              {
                title: 'Talos Linux vs k3s Production Benchmarks',
                angleType: 'COMPARISON' in {} ? 'TRENDING' : 'COMPETITOR_GAP',
                momentumScore: 88,
                difficulty: 'MEDIUM',
                hookThesis: 'Eliminate SSH and OS drift across bare-metal nodes',
                targetKeywords: ['talos linux', 'k3s vs talos'],
              },
            ],
            competitorGaps: [
              {
                topic: 'Automated etcd backup restores',
                underservedNeed: 'Competitors skip disaster recovery drills',
                differentiationAngle: 'Live destructive node failure recovery test',
                estimatedCtrPotential: 'HIGH',
              },
            ],
            searchKeywords: ['talos linux tutorial', 'kubernetes bare metal 2026'],
            recommendedNextStep: 'Pick Talos benchmark angle for Idea scoring',
          }),
          tokenUsage: { promptTokens: 320, completionTokens: 180, totalTokens: 500 },
        };
      },
    });

    const router = new LlmClientRouter({
      defaultProvider: 'gemini',
      adapters: { gemini: geminiMock },
    });
    const registry = new AgentRegistry(true);

    const res = await registry.execute(
      AgentType.RESEARCH,
      {
        workspaceId: 'ws-res-1',
        threadId: 'res-1',
        input: {
          niche: 'Kubernetes on bare metal',
          competitorHandles: ['@homelabpro'],
        },
      },
      { llmRouter: router },
    );

    expect(attempt).toBe(2);
    expect(res.status).toBe('COMPLETED');
    expect(res.output?.['niche']).toBe('Kubernetes on bare metal');
    expect(res.output?.['searchKeywords']).toEqual([
      { keyword: 'talos linux tutorial', intent: 'DISCOVERY', priority: 'MEDIUM' },
      {
        keyword: 'kubernetes bare metal 2026',
        intent: 'DISCOVERY',
        priority: 'MEDIUM',
      },
    ]);
    expect(res.output?.['competitorGaps']).toHaveLength(1);
    expect(res.tokenUsage.totalTokens).toBe(760);
  });
});
