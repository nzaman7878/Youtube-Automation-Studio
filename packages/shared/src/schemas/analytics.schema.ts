import { z } from 'zod';

export enum MetricTrend {
  UP = 'UP',
  DOWN = 'DOWN',
  STABLE = 'STABLE',
}

export const MetricTrendSchema = z.nativeEnum(MetricTrend);

export const RetentionPointSchema = z.object({
  second: z.number().nonnegative(),
  percentage: z.number().min(0).max(100),
});

export const VideoAnalyticsSnapshotSchema = z.object({
  videoId: z.string().uuid(),
  youtubeVideoId: z.string(),
  views: z.number().int().nonnegative(),
  watchTimeHours: z.number().nonnegative(),
  averageViewDurationSeconds: z.number().nonnegative(),
  averageViewPercentage: z.number().min(0).max(100),
  impressions: z.number().int().nonnegative(),
  ctrPercent: z.number().min(0).max(100),
  likes: z.number().int().nonnegative(),
  comments: z.number().int().nonnegative(),
  shares: z.number().int().nonnegative(),
  estimatedRevenueUsd: z.number().nonnegative().optional(),
  retentionCurve: z.array(RetentionPointSchema).default([]),
  capturedAt: z.date(),
});

export const ChannelAnalyticsSnapshotSchema = z.object({
  channelId: z.string().uuid(),
  youtubeChannelId: z.string(),
  dateRange: z.object({
    startDate: z.string(),
    endDate: z.string(),
  }),
  totalViews: z.number().int().nonnegative(),
  totalWatchTimeHours: z.number().nonnegative(),
  totalSubscribersGained: z.number().int().nonnegative(),
  totalSubscribersLost: z.number().int().nonnegative(),
  netSubscribers: z.number().int(),
  totalImpressions: z.number().int().nonnegative(),
  overallCtrPercent: z.number().min(0).max(100),
  estimatedRevenueUsd: z.number().nonnegative().optional(),
  capturedAt: z.date(),
});

export const AnalyticsWindowEnum = z.enum(['7D', '28D', '90D']);

export const GetChannelAnalyticsOverviewQuerySchema = z.object({
  channelId: z.string().trim().min(1).optional(),
  window: AnalyticsWindowEnum.default('28D'),
});

export const ChannelOverviewDailyPointSchema = z.object({
  date: z.string(),
  views: z.number().int().nonnegative(),
  watchTimeHours: z.number().nonnegative(),
  subscribersNet: z.number().int(),
  impressions: z.number().int().nonnegative(),
  ctrPercent: z.number().min(0).max(100),
});

export const ChannelAnalyticsTopVideoSchema = z.object({
  videoId: z.string(),
  channelId: z.string(),
  title: z.string(),
  youtubeVideoId: z.string().optional(),
  views: z.number().int().nonnegative(),
  likes: z.number().int().nonnegative(),
  comments: z.number().int().nonnegative(),
  estimatedWatchTimeHours: z.number().nonnegative(),
  engagementRatePercent: z.number().min(0).max(100),
});

export const ChannelAnalyticsOverviewResponseSchema = z.object({
  window: AnalyticsWindowEnum,
  dateRange: z.object({
    startDate: z.string(),
    endDate: z.string(),
  }),
  selectedChannelId: z.string(),
  kpis: z.object({
    totalViews: z.number().int().nonnegative(),
    totalSubscribers: z.number().int().nonnegative(),
    estimatedWatchTimeHours: z.number().nonnegative(),
    netSubscribersDelta: z.number().int(),
    totalLikes: z.number().int().nonnegative(),
    totalComments: z.number().int().nonnegative(),
    avgEngagementRatePercent: z.number().min(0).max(100),
    ctrPercent: z.number().min(0).max(100),
    viewsTrend: MetricTrendSchema,
  }),
  dailySeries: z.array(ChannelOverviewDailyPointSchema),
  topVideos: z.array(ChannelAnalyticsTopVideoSchema),
});

export const GetVideoAnalyticsQuerySchema = z.object({
  window: AnalyticsWindowEnum.default('28D'),
});

export const RetentionDropOffSegmentSchema = z.object({
  startSecond: z.number().nonnegative(),
  endSecond: z.number().nonnegative(),
  startPercentage: z.number().min(0).max(100),
  endPercentage: z.number().min(0).max(100),
  dropPercentage: z.number().min(0).max(100),
  label: z.string(),
});

export const TrafficSourceItemSchema = z.object({
  source: z.enum([
    'BROWSE_FEATURES',
    'YOUTUBE_SEARCH',
    'SUGGESTED_VIDEOS',
    'EXTERNAL',
    'DIRECT_UNKNOWN',
  ]),
  views: z.number().int().nonnegative(),
  percentage: z.number().min(0).max(100),
});

export const VideoAnalyticsDetailResponseSchema = z.object({
  videoId: z.string(),
  channelId: z.string(),
  title: z.string(),
  youtubeVideoId: z.string().optional(),
  window: AnalyticsWindowEnum,
  durationSeconds: z.number().int().positive(),
  metrics: z.object({
    views: z.number().int().nonnegative(),
    watchTimeHours: z.number().nonnegative(),
    averageViewDurationSeconds: z.number().nonnegative(),
    averageViewPercentage: z.number().min(0).max(100),
    impressions: z.number().int().nonnegative(),
    ctrPercent: z.number().min(0).max(100),
    likes: z.number().int().nonnegative(),
    comments: z.number().int().nonnegative(),
    engagementRatePercent: z.number().min(0).max(100),
  }),
  retentionCurve: z.array(RetentionPointSchema),
  dropOffInsights: z.array(RetentionDropOffSegmentSchema),
  trafficSources: z.array(TrafficSourceItemSchema),
  channelBenchmarks: z.object({
    channelAvgViewPercentage: z.number().min(0).max(100),
    deltaFromChannelAvgPercent: z.number(),
  }),
});

export type RetentionPoint = z.infer<typeof RetentionPointSchema>;
export type VideoAnalyticsSnapshot = z.infer<typeof VideoAnalyticsSnapshotSchema>;
export type ChannelAnalyticsSnapshot = z.infer<typeof ChannelAnalyticsSnapshotSchema>;
export type AnalyticsWindow = z.infer<typeof AnalyticsWindowEnum>;
export type GetChannelAnalyticsOverviewQueryInput = z.infer<
  typeof GetChannelAnalyticsOverviewQuerySchema
>;
export type ChannelOverviewDailyPoint = z.infer<typeof ChannelOverviewDailyPointSchema>;
export type ChannelAnalyticsTopVideo = z.infer<typeof ChannelAnalyticsTopVideoSchema>;
export type ChannelAnalyticsOverviewResponse = z.infer<
  typeof ChannelAnalyticsOverviewResponseSchema
>;
export type GetVideoAnalyticsQueryInput = z.infer<typeof GetVideoAnalyticsQuerySchema>;
export type RetentionDropOffSegment = z.infer<typeof RetentionDropOffSegmentSchema>;
export type TrafficSourceItem = z.infer<typeof TrafficSourceItemSchema>;
export type VideoAnalyticsDetailResponse = z.infer<
  typeof VideoAnalyticsDetailResponseSchema
>;
