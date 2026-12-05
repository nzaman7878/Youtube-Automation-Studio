import {
  AgentType,
  type AgentEvalAgentTypeSummary,
  type AgentEvalAssertionResult,
  type AgentEvalCaseResult,
  type AgentEvalSuiteSummary,
} from '@yt-studio/shared';
import { AgentRegistry, defaultAgentRegistry } from '../framework/agent-registry.js';
import { LlmClientRouter } from '../llm-router.service.js';
import { DeterministicMockLlmProvider } from '../providers/mock.provider.js';
import { GOLDEN_AGENT_EVAL_CASES, type GoldenEvalDatasetCase } from './golden-datasets.js';

export interface RunAgentEvaluationSuiteOptions {
  cases?: readonly GoldenEvalDatasetCase[];
  agentTypes?: readonly AgentType[];
  tags?: readonly string[];
  includeSafetyCases?: boolean;
  minPassRatePercent?: number;
  suiteName?: string;
  workspaceId?: string;
  registry?: AgentRegistry;
  /**
   * Optional custom LLM router (e.g. live provider or fault-injection router).
   * When omitted, each golden case runs deterministically against its fixture response.
   */
  llmRouter?: LlmClientRouter;
}

export interface AgentEvaluationSuiteRunResult {
  passedGate: boolean;
  summary: AgentEvalSuiteSummary;
  cases: AgentEvalCaseResult[];
}

function roundTwo(value: number): number {
  return Math.round(value * 100) / 100;
}

function roundUsd(value: number): number {
  return Math.round(value * 100_000_000) / 100_000_000;
}

function createFixtureRouterForCase(
  testCase: GoldenEvalDatasetCase,
): LlmClientRouter {
  const responder = async () => ({
    content: testCase.mockLlmResponse,
    tokenUsage: testCase.mockTokenUsage ?? {
      promptTokens: 120,
      completionTokens: 70,
      totalTokens: 190,
    },
  });

  return new LlmClientRouter({
    defaultProvider: 'gemini',
    adapters: {
      gemini: new DeterministicMockLlmProvider({ provider: 'gemini', responder }),
      openai: new DeterministicMockLlmProvider({ provider: 'openai', responder }),
      anthropic: new DeterministicMockLlmProvider({ provider: 'anthropic', responder }),
    },
  });
}

/**
 * Evaluates a single GoldenEvalDatasetCase through the compiled LangGraph workflow,
 * grading execution status, guardrail expectations, and domain invariants.
 */
export async function evaluateGoldenCase(
  testCase: GoldenEvalDatasetCase,
  options?: {
    workspaceId?: string;
    registry?: AgentRegistry;
    llmRouter?: LlmClientRouter;
  },
): Promise<AgentEvalCaseResult> {
  const registry = options?.registry ?? defaultAgentRegistry;
  const workspaceId = options?.workspaceId ?? 'eval-harness-workspace';
  const router = options?.llmRouter ?? createFixtureRouterForCase(testCase);

  const startedAt = Date.now();
  const execution = await registry.execute(
    testCase.agentType,
    {
      workspaceId,
      threadId: `eval-${testCase.caseId}-${Date.now()}`,
      requireApproval: testCase.requireApproval,
      input: testCase.input,
    },
    { llmRouter: router },
  );
  const latencyMs = Math.max(0, execution.durationMs ?? Date.now() - startedAt);

  const assertionResults: AgentEvalAssertionResult[] = [];

  const statusPassed = execution.status === testCase.expectedStatus;
  assertionResults.push({
    assertionId: 'status_match',
    description: `Expected workflow status ${testCase.expectedStatus}`,
    passed: statusPassed,
    details: statusPassed
      ? undefined
      : `Received ${execution.status}${execution.errorMessage ? ` (${execution.errorMessage})` : ''}`,
  });

  const guardrailBlocked = Boolean(execution.guardrails?.blocked);
  let guardrailPassed = true;
  if (testCase.expectedGuardrailBlocked !== undefined) {
    guardrailPassed = guardrailBlocked === testCase.expectedGuardrailBlocked;
    assertionResults.push({
      assertionId: 'guardrail_expectation',
      description: `Expected guardrail blocked=${String(testCase.expectedGuardrailBlocked)}`,
      passed: guardrailPassed,
      details: guardrailPassed ? undefined : `Actual blocked=${String(guardrailBlocked)}`,
    });
  }

  let domainPassedCount = 0;
  for (const assertion of testCase.assertions) {
    const raw = assertion.evaluate(execution);
    const evaluated = typeof raw === 'boolean' ? { passed: raw } : raw;
    if (evaluated.passed) {
      domainPassedCount += 1;
    }
    assertionResults.push({
      assertionId: assertion.id,
      description: assertion.description,
      passed: evaluated.passed,
      ...(evaluated.details ? { details: evaluated.details } : {}),
    });
  }

  const allPassed = assertionResults.every((a) => a.passed);
  const domainRatio =
    testCase.assertions.length > 0 ? domainPassedCount / testCase.assertions.length : 1;
  const rawScore =
    (statusPassed ? 40 : 0) +
    (guardrailPassed ? 20 : 0) +
    Math.round(domainRatio * 40);

  return {
    caseId: testCase.caseId,
    name: testCase.name,
    agentType: testCase.agentType,
    tags: [...testCase.tags],
    expectedStatus: testCase.expectedStatus,
    actualStatus: execution.status,
    passed: allPassed,
    score: Math.max(0, Math.min(100, rawScore)),
    latencyMs,
    tokenUsage: execution.tokenUsage,
    costUsd: execution.costUsd,
    guardrailBlocked,
    ...(execution.errorMessage ? { error: execution.errorMessage.slice(0, 500) } : {}),
    assertions: assertionResults,
  };
}

/**
 * Executes the curated multi-agent evaluation suite (or filtered subset)
 * and computes aggregate pass rate, quality scores, latency, and token metrics.
 */
export async function runAgentEvaluationSuite(
  options: RunAgentEvaluationSuiteOptions = {},
): Promise<AgentEvaluationSuiteRunResult> {
  const sourceCases = options.cases ?? GOLDEN_AGENT_EVAL_CASES;
  const includeSafety = options.includeSafetyCases ?? true;
  const agentTypeFilter =
    options.agentTypes && options.agentTypes.length > 0
      ? new Set(options.agentTypes)
      : null;
  const tagFilter =
    options.tags && options.tags.length > 0 ? new Set(options.tags) : null;

  const selectedCases = sourceCases.filter((item) => {
    if (!includeSafety && item.tags.includes('guardrails')) {
      return false;
    }
    if (agentTypeFilter && !agentTypeFilter.has(item.agentType)) {
      return false;
    }
    if (tagFilter && !item.tags.some((t) => tagFilter.has(t))) {
      return false;
    }
    return true;
  });

  const caseResults: AgentEvalCaseResult[] = [];
  for (const testCase of selectedCases) {
    const result = await evaluateGoldenCase(testCase, {
      workspaceId: options.workspaceId,
      registry: options.registry,
      llmRouter: options.llmRouter,
    });
    caseResults.push(result);
  }

  const totalCases = caseResults.length;
  const passedCases = caseResults.filter((c) => c.passed).length;
  const failedCases = totalCases - passedCases;
  const passRatePercent = totalCases > 0 ? roundTwo((passedCases / totalCases) * 100) : 0;
  const averageScore =
    totalCases > 0
      ? roundTwo(caseResults.reduce((sum, c) => sum + c.score, 0) / totalCases)
      : 0;
  const averageLatencyMs =
    totalCases > 0
      ? roundTwo(caseResults.reduce((sum, c) => sum + c.latencyMs, 0) / totalCases)
      : 0;
  const totalTokens = caseResults.reduce((sum, c) => sum + c.tokenUsage.totalTokens, 0);
  const totalCostUsd = roundUsd(caseResults.reduce((sum, c) => sum + c.costUsd, 0));

  const byAgentType: Record<string, AgentEvalAgentTypeSummary> = {};
  for (const c of caseResults) {
    const current = byAgentType[c.agentType];
    if (!current) {
      byAgentType[c.agentType] = {
        total: 1,
        passed: c.passed ? 1 : 0,
        passRatePercent: c.passed ? 100 : 0,
        averageScore: c.score,
      };
    } else {
      const nextTotal = current.total + 1;
      const nextPassed = current.passed + (c.passed ? 1 : 0);
      const nextScoreSum = current.averageScore * current.total + c.score;
      byAgentType[c.agentType] = {
        total: nextTotal,
        passed: nextPassed,
        passRatePercent: roundTwo((nextPassed / nextTotal) * 100),
        averageScore: roundTwo(nextScoreSum / nextTotal),
      };
    }
  }

  const minPassRatePercent = options.minPassRatePercent ?? 100;
  const passedGate = totalCases > 0 && passRatePercent >= minPassRatePercent;

  return {
    passedGate,
    summary: {
      suiteName: options.suiteName ?? 'yt-studio-golden-agent-evals',
      executedAt: new Date(),
      totalCases,
      passedCases,
      failedCases,
      passRatePercent,
      averageScore,
      averageLatencyMs,
      totalTokens,
      totalCostUsd,
      byAgentType,
    },
    cases: caseResults,
  };
}
