import { describe, it, expect } from 'vitest';
import { AgentType, MetricTrend } from '@yt-studio/shared';
import {
  AgentRegistry,
  DeterministicMockLlmProvider,
  LlmClientRouter,
  buildAnalyticsPromptVariables,
  computeAnalyticsBenchmarks,
} from '../index.js';

describe('Phase 60: Analytics insight agent (@yt-studio/agents)', () => {
  it('computes engagement rate, retention cliffs, health score, and formats metricsJson prompt variables', () => {
    const benchmarks = computeAnalyticsBenchmarks({
      views: 10000,
      likes: 420,
      comments: 60,
      shares: 20, // 500 / 10000 = 5.0%
      ctrPercent: 8.5,
      retentionCurve: [
        { second: 0, percentage: 100 },
        { second: 15, percentage: 78 }, // delta 22 >= 15 => cliff at 15s
        { second: 60, percentage: 58 },
      ],
    });

    expect(benchmarks.overallCtrPercent).toBe(8.5);
    expect(benchmarks.engagementRatePercent).toBe(5);
    expect(benchmarks.retentionCliffSeconds).toBe(15);
    expect(benchmarks.averageRetentionPercent).toBeCloseTo(78.67, 1);
    expect(benchmarks.healthScore).toBeGreaterThanOrEqual(80);

    const vars = buildAnalyticsPromptVariables({
      windowLabel: 'last 7 days',
      channelName: 'Backend Scale',
      focusGoal: 'RETENTION',
      metrics: { views: 10000, ctrPercent: 8.5 },
    });

    expect(vars['windowLabel']).toBe('last 7 days');
    expect(vars['metricsJson']).toContain('"views":10000');
    expect(vars['metricsJson']).toContain('"focusGoal":"RETENTION"');
    expect(vars['metricsJson']).toContain('"channelName":"Backend Scale"');
  });

  it('repairs incomplete summaries, prioritizes nextExperiments, injects cliff risks, and enforces metricsJson', async () => {
    let attempts = 0;
    const openaiMock = new DeterministicMockLlmProvider({
      provider: 'openai',
      responder: async () => {
        attempts += 1;
        if (attempts === 1) {
          // Empty nextExperiments -> triggers LangGraph repair retry
          return {
            content: JSON.stringify({
              executiveSummary: 'Incomplete initial summary missing experiments',
              nextExperiments: [],
            }),
            tokenUsage: { promptTokens: 100, completionTokens: 20, totalTokens: 120 },
          };
        }

        return {
          content: JSON.stringify({
            executiveSummary:
              'Strong browse CTR (7.4%) drove 24k views, while an early hook drop-off weighed on average view percentage.',
            wins: [
              {
                title: 'High thumbnail-to-title alignment',
                metricName: 'ctrPercent',
                evidence: 'CTR stayed at 7.4% across 320k impressions',
                impactLevel: 'HIGH',
                trend: MetricTrend.UP,
              },
            ],
            dropOffRisks: [],
            nextExperiments: [
              {
                hypothesis: 'Trim end-screen buildup by 20 seconds',
                targetSurface: 'CTA',
                expectedImpact: 'MEDIUM',
                successMetric: 'End-screen click rate',
                priorityScore: 68,
              },
              {
                hypothesis: 'Move benchmark visual proof into the first 12 seconds',
                targetSurface: 'HOOK',
                expectedImpact: 'HIGH',
                successMetric: '30-second retention >= 70%',
                priorityScore: 95,
              },
            ],
          }),
          tokenUsage: { promptTokens: 210, completionTokens: 160, totalTokens: 370 },
        };
      },
    });

    const router = new LlmClientRouter({
      defaultProvider: 'openai',
      adapters: { openai: openaiMock },
    });
    const registry = new AgentRegistry(true);

    const res = await registry.execute(
      AgentType.ANALYTICS,
      {
        workspaceId: 'ws-analytics-60',
        threadId: 'analytics-thread-60',
        input: {
          windowLabel: 'last 28 days',
          metrics: {
            views: 24000,
            likes: 960,
            comments: 120,
            shares: 40,
            ctrPercent: 7.4,
            retentionCurve: [
              { second: 0, percentage: 100 },
              { second: 30, percentage: 55 }, // 45-point cliff at 30s
              { second: 180, percentage: 44 },
            ],
          },
        },
      },
      { llmRouter: router },
    );

    expect(attempts).toBe(2);
    expect(res.status).toBe('COMPLETED');

    const out = res.output as Record<string, unknown>;
    const experiments = out['nextExperiments'] as Array<Record<string, unknown>>;
    expect(experiments).toHaveLength(2);
    // Highest priorityScore sorted first
    expect(experiments[0]?.['priorityScore']).toBe(95);
    expect(experiments[0]?.['targetSurface']).toBe('HOOK');

    const risks = out['dropOffRisks'] as Array<Record<string, unknown>>;
    expect(risks.some((r) => String(r['title']).includes('30s'))).toBe(true);

    const benchmarks = out['computedBenchmarks'] as Record<string, unknown>;
    expect(benchmarks['retentionCliffSeconds']).toBe(30);
    expect(Number(benchmarks['engagementRatePercent'])).toBeGreaterThan(4);

    // Missing metricsJson fails cleanly
    const failed = await registry.execute(
      AgentType.ANALYTICS,
      {
        workspaceId: 'ws-analytics-60',
        threadId: 'analytics-missing-60',
        input: {},
      },
      { llmRouter: router },
    );
    expect(failed.status).toBe('FAILED');
    expect(failed.errorMessage).toContain('Missing required prompt variable');
  });
});
