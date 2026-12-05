import {
  AgentType,
  AnalyticsExperimentSurfaceEnum,
  AnalyticsImpactLevelEnum,
  AnalyticsInsightAgentOutputSchema,
  MetricTrend,
  type AnalyticsBenchmarks,
  type AnalyticsExperimentSurface,
  type AnalyticsImpactLevel,
  type PromptVariableValues,
} from '@yt-studio/shared';
import { type AgentGraphDefinition } from '../framework/agent-runtime.js';
import { type BaseAgentGraphState } from '../framework/agent-state.js';

const VALID_IMPACTS = new Set<string>(AnalyticsImpactLevelEnum.options);
const VALID_SURFACES = new Set<string>(AnalyticsExperimentSurfaceEnum.options);

function toFiniteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/**
 * Computes deterministic YouTube performance benchmarks, engagement rate,
 * steepest retention cliff second, and overall 0-100 health score.
 */
export function computeAnalyticsBenchmarks(
  metrics: Record<string, unknown> | undefined,
): AnalyticsBenchmarks {
  if (!metrics) {
    return {};
  }

  const ctr =
    toFiniteNumber(metrics['ctrPercent']) ?? toFiniteNumber(metrics['overallCtrPercent']);
  const overallCtrPercent =
    ctr !== undefined ? Math.max(0, Math.min(100, Math.round(ctr * 100) / 100)) : undefined;

  let averageRetentionPercent = toFiniteNumber(metrics['averageViewPercentage']);
  let retentionCliffSeconds: number | undefined;

  const rawCurve = Array.isArray(metrics['retentionCurve']) ? metrics['retentionCurve'] : [];
  const curve = rawCurve
    .map((pt) => {
      if (!pt || typeof pt !== 'object') return null;
      const rec = pt as Record<string, unknown>;
      const second = toFiniteNumber(rec['second']);
      const percentage = toFiniteNumber(rec['percentage']);
      if (second === undefined || percentage === undefined) return null;
      return { second, percentage };
    })
    .filter((pt): pt is NonNullable<typeof pt> => pt !== null)
    .sort((a, b) => a.second - b.second);

  if (curve.length > 0) {
    if (averageRetentionPercent === undefined) {
      const avg = curve.reduce((sum, pt) => sum + pt.percentage, 0) / curve.length;
      averageRetentionPercent = Math.round(avg * 100) / 100;
    }
    for (let i = 1; i < curve.length; i += 1) {
      const prev = curve[i - 1]!;
      const curr = curve[i]!;
      if (prev.percentage - curr.percentage >= 15) {
        retentionCliffSeconds = curr.second;
        break;
      }
    }
  }

  if (averageRetentionPercent !== undefined) {
    averageRetentionPercent = Math.max(
      0,
      Math.min(100, Math.round(averageRetentionPercent * 100) / 100),
    );
  }

  const views = toFiniteNumber(metrics['views']) ?? toFiniteNumber(metrics['totalViews']);
  const likes = toFiniteNumber(metrics['likes']) ?? 0;
  const comments = toFiniteNumber(metrics['comments']) ?? 0;
  const shares = toFiniteNumber(metrics['shares']) ?? 0;

  let engagementRatePercent: number | undefined;
  if (views !== undefined && views > 0 && (likes > 0 || comments > 0 || shares > 0)) {
    engagementRatePercent = Math.max(
      0,
      Math.min(100, Math.round(((likes + comments + shares) / views) * 10000) / 100),
    );
  }

  let healthScore = 55;
  if (overallCtrPercent !== undefined) {
    if (overallCtrPercent >= 8) healthScore += 18;
    else if (overallCtrPercent >= 5) healthScore += 10;
    else if (overallCtrPercent < 3) healthScore -= 10;
  }
  if (averageRetentionPercent !== undefined) {
    if (averageRetentionPercent >= 55) healthScore += 18;
    else if (averageRetentionPercent >= 40) healthScore += 10;
    else if (averageRetentionPercent < 25) healthScore -= 12;
  }
  if (engagementRatePercent !== undefined) {
    if (engagementRatePercent >= 4) healthScore += 9;
    else if (engagementRatePercent >= 2) healthScore += 5;
  }
  if (retentionCliffSeconds !== undefined && retentionCliffSeconds <= 30) {
    healthScore -= 8;
  }

  return {
    overallCtrPercent,
    averageRetentionPercent,
    engagementRatePercent,
    retentionCliffSeconds,
    healthScore: Math.max(0, Math.min(100, Math.round(healthScore))),
  };
}

/**
 * Maps channel/video analytics snapshots into `analytics.insight_summary` variables
 * while leaving `metricsJson` undefined if no metrics payload was supplied.
 */
export function buildAnalyticsPromptVariables(
  input: Record<string, unknown>,
  _state?: BaseAgentGraphState,
): PromptVariableValues {
  const vars: PromptVariableValues = {};

  if (typeof input['windowLabel'] === 'string' && input['windowLabel'].trim()) {
    vars['windowLabel'] = input['windowLabel'].trim();
  }

  if (typeof input['metricsJson'] === 'string' && input['metricsJson'].trim()) {
    vars['metricsJson'] = input['metricsJson'].trim();
    return vars;
  }

  const rawMetrics =
    input['metrics'] && typeof input['metrics'] === 'object'
      ? (input['metrics'] as Record<string, unknown>)
      : undefined;

  if (rawMetrics && Object.keys(rawMetrics).length > 0) {
    const contextEnvelope: Record<string, unknown> = {
      ...rawMetrics,
    };
    if (typeof input['channelName'] === 'string' && input['channelName'].trim()) {
      contextEnvelope['channelName'] = input['channelName'].trim();
    }
    if (typeof input['videoTitle'] === 'string' && input['videoTitle'].trim()) {
      contextEnvelope['videoTitle'] = input['videoTitle'].trim();
    }
    if (typeof input['focusGoal'] === 'string' && input['focusGoal'].trim()) {
      contextEnvelope['focusGoal'] = input['focusGoal'].trim();
    }
    vars['metricsJson'] = JSON.stringify(contextEnvelope);
  }

  return vars;
}

function normalizeFindingList(raw: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((entry) => {
      if (typeof entry === 'string' && entry.trim()) {
        return {
          title: entry.trim().slice(0, 160),
          evidence: entry.trim().slice(0, 400),
          impactLevel: 'MEDIUM' as AnalyticsImpactLevel,
        };
      }
      if (!entry || typeof entry !== 'object') return null;
      const rec = entry as Record<string, unknown>;
      const title =
        typeof rec['title'] === 'string' && rec['title'].trim()
          ? rec['title'].trim().slice(0, 160)
          : '';
      if (!title) return null;

      const evidence =
        typeof rec['evidence'] === 'string' && rec['evidence'].trim()
          ? rec['evidence'].trim().slice(0, 400)
          : title;

      const rawImpact =
        typeof rec['impactLevel'] === 'string' ? rec['impactLevel'].trim().toUpperCase() : '';
      const impactLevel: AnalyticsImpactLevel = VALID_IMPACTS.has(rawImpact)
        ? (rawImpact as AnalyticsImpactLevel)
        : 'MEDIUM';

      return {
        ...rec,
        title,
        evidence,
        impactLevel,
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);
}

/**
 * Normalizes LLM insight responses, sorts experiments descending by priority, calculates
 * deterministic benchmarks, and flags early retention drop-off cliffs automatically.
 */
export function normalizeAnalyticsOutput(
  parsed: Record<string, unknown> | undefined,
  _raw: string,
  state: BaseAgentGraphState,
): Record<string, unknown> {
  if (!parsed) {
    return {};
  }

  const rawExperiments = Array.isArray(parsed['nextExperiments'])
    ? parsed['nextExperiments']
    : [];
  const normalizedExperiments = rawExperiments
    .map((entry) => {
      if (typeof entry === 'string' && entry.trim()) {
        return {
          hypothesis: entry.trim().slice(0, 400),
          targetSurface: 'HOOK' as AnalyticsExperimentSurface,
          expectedImpact: 'MEDIUM' as AnalyticsImpactLevel,
          successMetric: 'CTR & average view percentage',
          priorityScore: 75,
        };
      }
      if (!entry || typeof entry !== 'object') return null;
      const rec = entry as Record<string, unknown>;
      const hypothesis =
        typeof rec['hypothesis'] === 'string' && rec['hypothesis'].trim()
          ? rec['hypothesis'].trim().slice(0, 400)
          : '';
      if (!hypothesis) return null;

      const rawSurface =
        typeof rec['targetSurface'] === 'string'
          ? rec['targetSurface'].trim().toUpperCase()
          : '';
      const targetSurface: AnalyticsExperimentSurface = VALID_SURFACES.has(rawSurface)
        ? (rawSurface as AnalyticsExperimentSurface)
        : 'HOOK';

      const rawImpact =
        typeof rec['expectedImpact'] === 'string'
          ? rec['expectedImpact'].trim().toUpperCase()
          : '';
      const expectedImpact: AnalyticsImpactLevel = VALID_IMPACTS.has(rawImpact)
        ? (rawImpact as AnalyticsImpactLevel)
        : 'MEDIUM';

      const priorityRaw = toFiniteNumber(rec['priorityScore']);
      const priorityScore =
        priorityRaw !== undefined ? Math.max(1, Math.min(100, Math.round(priorityRaw))) : 75;

      return {
        ...rec,
        hypothesis,
        targetSurface,
        expectedImpact,
        successMetric:
          typeof rec['successMetric'] === 'string' && rec['successMetric'].trim()
            ? rec['successMetric'].trim().slice(0, 160)
            : 'CTR & retention',
        priorityScore,
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null)
    .sort((a, b) => b.priorityScore - a.priorityScore);

  const metricsObj =
    state.input['metrics'] && typeof state.input['metrics'] === 'object'
      ? (state.input['metrics'] as Record<string, unknown>)
      : undefined;
  const computedBenchmarks = computeAnalyticsBenchmarks(metricsObj);

  const dropOffRisks = normalizeFindingList(parsed['dropOffRisks']);
  if (
    computedBenchmarks.retentionCliffSeconds !== undefined &&
    !dropOffRisks.some((r) => String(r['metricName'] ?? '').includes('retention'))
  ) {
    dropOffRisks.push({
      title: `Retention cliff detected around ${computedBenchmarks.retentionCliffSeconds}s`,
      metricName: 'retentionCurve',
      evidence: `Viewer retention dropped >=15 percentage points by ${computedBenchmarks.retentionCliffSeconds}s.`,
      impactLevel: 'HIGH',
      trend: MetricTrend.DOWN,
    });
  }

  return {
    ...parsed,
    windowLabel:
      typeof parsed['windowLabel'] === 'string' && parsed['windowLabel'].trim()
        ? parsed['windowLabel'].trim()
        : typeof state.input['windowLabel'] === 'string' && state.input['windowLabel'].trim()
          ? state.input['windowLabel'].trim()
          : 'last 28 days',
    wins: normalizeFindingList(parsed['wins']),
    dropOffRisks,
    nextExperiments: normalizedExperiments,
    computedBenchmarks,
  };
}

export const ANALYTICS_AGENT_DEFINITION: AgentGraphDefinition = {
  agentType: AgentType.ANALYTICS,
  name: 'Analytics Insight Agent',
  description:
    'Analyzes CTR, retention curves, engagement rates, and impressions to prioritize channel growth experiments.',
  promptKey: 'analytics.insight_summary',
  outputSchema: AnalyticsInsightAgentOutputSchema,
  maxRepairRetries: 1,
  mapInputToPromptVariables: buildAnalyticsPromptVariables,
  normalizeOutput: normalizeAnalyticsOutput,
};
