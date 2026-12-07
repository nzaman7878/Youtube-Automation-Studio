import { z } from 'zod';

export enum ABTestType {
  TITLE = 'TITLE',
  THUMBNAIL = 'THUMBNAIL',
  TITLE_AND_THUMBNAIL = 'TITLE_AND_THUMBNAIL',
}

export enum ABTestStatus {
  DRAFT = 'DRAFT',
  RUNNING = 'RUNNING',
  PAUSED = 'PAUSED',
  CONCLUDED = 'CONCLUDED',
  STOPPED = 'STOPPED',
}

export const ABTestTypeSchema = z.nativeEnum(ABTestType);
export const ABTestStatusSchema = z.nativeEnum(ABTestStatus);

export const ABTestVariantSchema = z.object({
  id: z.string().uuid(),
  label: z.string().min(1), // e.g. 'Variant A (Control)', 'Variant B'
  title: z.string().max(100).optional(),
  thumbnailUrl: z.string().url().optional(),
  impressions: z.number().int().nonnegative().default(0),
  clicks: z.number().int().nonnegative().default(0),
  ctrPercent: z.number().min(0).max(100).default(0),
  watchTimeMinutes: z.number().nonnegative().default(0),
  isActive: z.boolean().default(false),
  activeSince: z.date().optional(),
});

export const ABTestSchema = z.object({
  id: z.string().uuid(),
  workspaceId: z.string().uuid(),
  channelId: z.string().uuid(),
  videoId: z.string().uuid(),
  testType: ABTestTypeSchema,
  status: ABTestStatusSchema.default(ABTestStatus.DRAFT),
  variants: z.array(ABTestVariantSchema).min(2).max(4),
  rotationIntervalHours: z.number().int().positive().default(24),
  confidenceThresholdPercent: z.number().min(80).max(99).default(95),
  winnerVariantId: z.string().uuid().optional(),
  currentVariantIndex: z.number().int().nonnegative().default(0),
  startedAt: z.date().optional(),
  endedAt: z.date().optional(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export const ABTestVariantInputSchema = z.object({
  id: z.string().trim().min(1).optional(),
  label: z.string().trim().min(1, 'Variant label is required').max(80),
  title: z.string().trim().min(1).max(100).optional(),
  thumbnailUrl: z.string().url().optional(),
  impressions: z.coerce.number().int().nonnegative().default(0),
  clicks: z.coerce.number().int().nonnegative().default(0),
  watchTimeMinutes: z.coerce.number().nonnegative().default(0),
});

export const CreateABTestRequestSchema = z
  .object({
    workspaceId: z.string().trim().min(1).optional(),
    channelId: z.string().trim().min(1, 'channelId is required'),
    videoId: z.string().trim().min(1, 'videoId is required'),
    testType: ABTestTypeSchema,
    variants: z.array(ABTestVariantInputSchema).min(2).max(4),
    rotationIntervalHours: z.coerce.number().int().min(1).max(168).default(24),
    confidenceThresholdPercent: z.coerce.number().min(80).max(99).default(95),
  })
  .superRefine((data, ctx) => {
    const needsTitle =
      data.testType === ABTestType.TITLE ||
      data.testType === ABTestType.TITLE_AND_THUMBNAIL;
    const needsThumb =
      data.testType === ABTestType.THUMBNAIL ||
      data.testType === ABTestType.TITLE_AND_THUMBNAIL;

    data.variants.forEach((variant, idx) => {
      if (needsTitle && !variant.title?.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Variant ${idx + 1} requires a title for ${data.testType} test`,
          path: ['variants', idx, 'title'],
        });
      }
      if (needsThumb && !variant.thumbnailUrl?.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Variant ${idx + 1} requires a valid thumbnailUrl for ${data.testType} test`,
          path: ['variants', idx, 'thumbnailUrl'],
        });
      }
    });
  });

export const ListABTestsQuerySchema = z.object({
  channelId: z.string().trim().min(1).optional(),
  videoId: z.string().trim().min(1).optional(),
  status: ABTestStatusSchema.optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(24),
});

export const RecordVariantMetricsRequestSchema = z.object({
  impressionsDelta: z.coerce.number().int().nonnegative().default(0),
  clicksDelta: z.coerce.number().int().nonnegative().default(0),
  watchTimeMinutesDelta: z.coerce.number().nonnegative().default(0),
});

export const ConcludeABTestRequestSchema = z.object({
  winnerVariantId: z.string().trim().min(1).optional(),
});

export interface ABTestSignificanceResult {
  leadingVariantId?: string;
  confidencePercent: number;
  isStatisticallySignificant: boolean;
  liftPercent: number;
}

export function evaluateABTestSignificance(
  variants: readonly { id: string; impressions: number; clicks: number }[],
  thresholdPercent = 95,
): ABTestSignificanceResult {
  if (variants.length < 2) {
    return {
      leadingVariantId: variants[0]?.id,
      confidencePercent: 0,
      isStatisticallySignificant: false,
      liftPercent: 0,
    };
  }

  const sorted = [...variants].sort((a, b) => {
    const rateA = a.impressions > 0 ? a.clicks / a.impressions : 0;
    const rateB = b.impressions > 0 ? b.clicks / b.impressions : 0;
    return rateB - rateA;
  });

  const best = sorted[0]!;
  const runnerUp = sorted[1]!;

  if (best.impressions < 30 || runnerUp.impressions < 30) {
    return {
      leadingVariantId: best.id,
      confidencePercent: 0,
      isStatisticallySignificant: false,
      liftPercent: 0,
    };
  }

  const p1 = best.clicks / best.impressions;
  const p2 = runnerUp.clicks / runnerUp.impressions;
  const pooled =
    (best.clicks + runnerUp.clicks) / (best.impressions + runnerUp.impressions);
  const se = Math.sqrt(
    Math.max(
      1e-9,
      pooled * (1 - pooled) * (1 / best.impressions + 1 / runnerUp.impressions),
    ),
  );
  const zScore = Math.abs(p1 - p2) / se;

  // Approximate two-sided normal confidence mapping
  const approxConfidence =
    zScore >= 2.58
      ? 99
      : zScore >= 1.96
        ? 95
        : zScore >= 1.645
          ? 90
          : Math.min(89, Math.round(zScore * 50));

  const liftPercent =
    p2 > 0 ? Number((((p1 - p2) / p2) * 100).toFixed(1)) : 0;

  return {
    leadingVariantId: best.id,
    confidencePercent: approxConfidence,
    isStatisticallySignificant: approxConfidence >= thresholdPercent,
    liftPercent,
  };
}

export type ABTestVariant = z.infer<typeof ABTestVariantSchema>;
export type ABTest = z.infer<typeof ABTestSchema>;
export type ABTestVariantInput = z.infer<typeof ABTestVariantInputSchema>;
export type CreateABTestInput = z.infer<typeof CreateABTestRequestSchema>;
export type ListABTestsQueryInput = z.infer<typeof ListABTestsQuerySchema>;
export type RecordVariantMetricsInput = z.infer<
  typeof RecordVariantMetricsRequestSchema
>;
export type ConcludeABTestInput = z.infer<typeof ConcludeABTestRequestSchema>;
