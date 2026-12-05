import { describe, it, expect } from 'vitest';
import { AgentType } from '@yt-studio/shared';
import {
  GOLDEN_AGENT_EVAL_CASES,
  runAgentEvaluationSuite,
} from '../index.js';

describe('Phase 64: Agent evaluation harness (@yt-studio/agents)', () => {
  it('executes all 12 golden cases across all 9 AgentTypes, HITL gates, and guardrails with 100% pass rate', async () => {
    const result = await runAgentEvaluationSuite();

    expect(result.passedGate).toBe(true);
    expect(result.summary.totalCases).toBe(GOLDEN_AGENT_EVAL_CASES.length);
    expect(result.summary.totalCases).toBe(12);
    expect(result.summary.passedCases).toBe(12);
    expect(result.summary.failedCases).toBe(0);
    expect(result.summary.passRatePercent).toBe(100);
    expect(result.summary.averageScore).toBe(100);

    for (const agentType of Object.values(AgentType)) {
      expect(result.summary.byAgentType[agentType]).toBeDefined();
      expect(result.summary.byAgentType[agentType]?.passRatePercent).toBe(100);
    }
  });

  it('supports filtering evaluation runs by agentTypes, tags, and includeSafetyCases flag', async () => {
    const seoOnly = await runAgentEvaluationSuite({
      agentTypes: [AgentType.SEO],
      includeSafetyCases: false,
    });

    expect(seoOnly.passedGate).toBe(true);
    expect(seoOnly.cases.every((c) => c.agentType === AgentType.SEO)).toBe(true);
    expect(seoOnly.cases.some((c) => c.tags.includes('guardrails'))).toBe(false);
    expect(seoOnly.summary.totalCases).toBe(2);

    const safetyOnly = await runAgentEvaluationSuite({
      tags: ['guardrails'],
    });
    expect(safetyOnly.passedGate).toBe(true);
    expect(safetyOnly.summary.totalCases).toBe(2);
    expect(safetyOnly.cases.every((c) => c.guardrailBlocked)).toBe(true);
  });

  it('flags regression failures when an invariant assertion fails or passRate drops below threshold', async () => {
    const faultyCase = {
      ...GOLDEN_AGENT_EVAL_CASES.find((c) => c.caseId === 'eval-seo-01')!,
      caseId: 'eval-seo-regression',
      mockLlmResponse: 'not valid json at all',
    };

    const result = await runAgentEvaluationSuite({
      cases: [faultyCase],
      minPassRatePercent: 100,
    });

    expect(result.passedGate).toBe(false);
    expect(result.summary.failedCases).toBe(1);
    expect(result.summary.passRatePercent).toBe(0);
    expect(result.cases[0]?.actualStatus).toBe('FAILED');
    expect(result.cases[0]?.passed).toBe(false);
  });
});
