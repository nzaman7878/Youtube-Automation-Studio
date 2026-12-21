import { z } from 'zod';
import {
  SubscriptionTier,
  SubscriptionTierSchema,
  WORKSPACE_WORKFLOW_LIMITS,
} from './workspace.schema.js';

export interface PlanEntitlements {
  tier: SubscriptionTier;
  name: string;
  monthlyPriceUsd: number;
  maxChannels: number;
  maxTeamMembers: number;
  maxActiveWorkflows: number;
  monthlyAiGenerationsLimit: number;
  monthlyUploadJobsLimit: number;
  dailyYoutubeQuotaUnits: number;
}

export const PLAN_CATALOG: Readonly<Record<SubscriptionTier, PlanEntitlements>> = {
  [SubscriptionTier.STARTER]: {
    tier: SubscriptionTier.STARTER,
    name: 'Starter',
    monthlyPriceUsd: 0,
    maxChannels: 1,
    maxTeamMembers: 3,
    maxActiveWorkflows: WORKSPACE_WORKFLOW_LIMITS[SubscriptionTier.STARTER],
    monthlyAiGenerationsLimit: 50,
    monthlyUploadJobsLimit: 30,
    dailyYoutubeQuotaUnits: 10000,
  },
  [SubscriptionTier.PRO]: {
    tier: SubscriptionTier.PRO,
    name: 'Pro Creator',
    monthlyPriceUsd: 29,
    maxChannels: 5,
    maxTeamMembers: 10,
    maxActiveWorkflows: WORKSPACE_WORKFLOW_LIMITS[SubscriptionTier.PRO],
    monthlyAiGenerationsLimit: 500,
    monthlyUploadJobsLimit: 300,
    dailyYoutubeQuotaUnits: 25000,
  },
  [SubscriptionTier.AGENCY]: {
    tier: SubscriptionTier.AGENCY,
    name: 'Agency',
    monthlyPriceUsd: 99,
    maxChannels: 25,
    maxTeamMembers: 50,
    maxActiveWorkflows: WORKSPACE_WORKFLOW_LIMITS[SubscriptionTier.AGENCY],
    monthlyAiGenerationsLimit: 2500,
    monthlyUploadJobsLimit: 2000,
    dailyYoutubeQuotaUnits: 100000,
  },
  [SubscriptionTier.ENTERPRISE]: {
    tier: SubscriptionTier.ENTERPRISE,
    name: 'Enterprise',
    monthlyPriceUsd: 299,
    maxChannels: Number.MAX_SAFE_INTEGER,
    maxTeamMembers: Number.MAX_SAFE_INTEGER,
    maxActiveWorkflows: WORKSPACE_WORKFLOW_LIMITS[SubscriptionTier.ENTERPRISE],
    monthlyAiGenerationsLimit: Number.MAX_SAFE_INTEGER,
    monthlyUploadJobsLimit: Number.MAX_SAFE_INTEGER,
    dailyYoutubeQuotaUnits: 500000,
  },
};

export const ChangePlanSchema = z.object({
  tier: SubscriptionTierSchema,
});

export type ChangePlanInput = z.infer<typeof ChangePlanSchema>;

export type UsageResourceKey =
  | 'channels'
  | 'members'
  | 'workflows'
  | 'aiGenerations'
  | 'uploadJobs';

export interface UsageMetricSummary {
  used: number;
  limit: number;
  unlimited: boolean;
  percentUsed: number;
  exceeded: boolean;
}

export function getPlanEntitlements(tier: SubscriptionTier): PlanEntitlements {
  return PLAN_CATALOG[tier] ?? PLAN_CATALOG[SubscriptionTier.STARTER];
}

export function evaluateUsageLimit(used: number, limit: number): UsageMetricSummary {
  const unlimited = limit >= Number.MAX_SAFE_INTEGER;
  const percentUsed = unlimited || limit <= 0 ? 0 : Math.min(100, Math.round((used / limit) * 100));
  return {
    used,
    limit,
    unlimited,
    percentUsed,
    exceeded: !unlimited && used >= limit,
  };
}
