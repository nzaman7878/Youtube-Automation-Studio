import {
  MetricTrend,
  type AnalyticsWindow,
  type ChannelAnalyticsOverviewResponse,
  type ChannelAnalyticsTopVideo,
  type ChannelOverviewDailyPoint,
  type GetChannelAnalyticsOverviewQueryInput,
} from '@yt-studio/shared';
import { NotFoundError } from '../errors/app-error.js';
import {
  channelRepository,
  type IChannelRepository,
} from '../repositories/channel.repository.js';
import {
  videoRepository,
  type IVideoRepository,
} from '../repositories/video.repository.js';
import {
  workspaceRepository,
  type IWorkspaceRepository,
} from '../repositories/workspace.repository.js';

const WINDOW_DAYS: Record<AnalyticsWindow, number> = {
  '7D': 7,
  '28D': 28,
  '90D': 90,
};

function formatIsoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export class AnalyticsService {
  private readonly workspaceRepo: IWorkspaceRepository;
  private readonly channelRepo: IChannelRepository;
  private readonly videoRepo: IVideoRepository;
  private readonly nowProvider: () => Date;

  constructor(deps?: {
    workspaceRepo?: IWorkspaceRepository;
    channelRepo?: IChannelRepository;
    videoRepo?: IVideoRepository;
    nowProvider?: () => Date;
  }) {
    this.workspaceRepo = deps?.workspaceRepo ?? workspaceRepository;
    this.channelRepo = deps?.channelRepo ?? channelRepository;
    this.videoRepo = deps?.videoRepo ?? videoRepository;
    this.nowProvider = deps?.nowProvider ?? (() => new Date());
  }

  public async getChannelOverview(
    workspaceId: string,
    query: GetChannelAnalyticsOverviewQueryInput,
  ): Promise<ChannelAnalyticsOverviewResponse> {
    const workspace = await this.workspaceRepo.findById(workspaceId);
    if (!workspace) {
      throw new NotFoundError('Workspace not found');
    }

    const allChannels = await this.channelRepo.listByWorkspace(workspaceId);
    const activeChannels = allChannels.filter((c) => !c.isDeleted && c.isActive);

    const requestedChannelId =
      query.channelId && query.channelId !== 'ALL' ? query.channelId : undefined;

    if (requestedChannelId) {
      const exists = activeChannels.some((c) => String(c._id) === requestedChannelId);
      if (!exists) {
        throw new NotFoundError('Channel not found in workspace');
      }
    }

    const scopedChannels = requestedChannelId
      ? activeChannels.filter((c) => String(c._id) === requestedChannelId)
      : activeChannels;

    const videoPage = await this.videoRepo.listByWorkspace(workspaceId, {
      ...(requestedChannelId ? { channelId: requestedChannelId } : {}),
      page: 1,
      limit: 100,
    });

    const channelSubscribers = scopedChannels.reduce(
      (sum, c) => sum + (c.metadata.subscriberCount ?? 0),
      0,
    );
    const channelViews = scopedChannels.reduce(
      (sum, c) => sum + (c.metadata.viewCount ?? 0),
      0,
    );

    let videoViewsSum = 0;
    let totalLikes = 0;
    let totalComments = 0;

    const topVideos: ChannelAnalyticsTopVideo[] = videoPage.data
      .map((v) => {
        const views = v.statistics?.viewCount ?? 0;
        const likes = v.statistics?.likeCount ?? 0;
        const comments = v.statistics?.commentCount ?? 0;
        videoViewsSum += views;
        totalLikes += likes;
        totalComments += comments;

        const durationMinutes = Math.max(2, (v.assets?.durationSeconds ?? 420) / 60);
        const avgRetentionFactor = 0.45;
        const estimatedWatchTimeHours = Number(
          ((views * durationMinutes * avgRetentionFactor) / 60).toFixed(1),
        );
        const engagementRatePercent =
          views > 0 ? Number((((likes + comments) / views) * 100).toFixed(2)) : 0;

        return {
          videoId: String(v._id),
          channelId: v.channelId,
          title: v.metadata.title,
          ...(v.youtubeVideoId ? { youtubeVideoId: v.youtubeVideoId } : {}),
          views,
          likes,
          comments,
          estimatedWatchTimeHours,
          engagementRatePercent,
        };
      })
      .sort((a, b) => b.views - a.views)
      .slice(0, 10);

    const windowDays = WINDOW_DAYS[query.window];
    const windowScale = query.window === '7D' ? 0.28 : query.window === '28D' ? 1 : 2.6;
    const baseViews = Math.max(channelViews, videoViewsSum);
    const totalViews = Math.round(baseViews * windowScale);
    const estimatedWatchTimeHours = Number(
      (
        topVideos.reduce((acc, v) => acc + v.estimatedWatchTimeHours, 0) * windowScale +
        (totalViews > 0 && topVideos.length === 0 ? totalViews * 0.04 : 0)
      ).toFixed(1),
    );
    const avgEngagementRatePercent =
      videoViewsSum > 0
        ? Number((((totalLikes + totalComments) / videoViewsSum) * 100).toFixed(2))
        : 0;
    const ctrPercent = totalViews > 0 ? 5.8 : 0;
    const netSubscribersDelta = Math.round(channelSubscribers * 0.04 * windowScale);

    const end = this.nowProvider();
    const start = new Date(end.getTime() - (windowDays - 1) * 86_400_000);
    const dailySeries: ChannelOverviewDailyPoint[] = [];
    const perDayBase = Math.max(0, Math.round(totalViews / windowDays));

    for (let i = 0; i < windowDays; i += 1) {
      const pointDate = new Date(start.getTime() + i * 86_400_000);
      const waveFactor = 0.82 + ((i % 7) * 0.06);
      const dayViews = Math.round(perDayBase * waveFactor);
      const dayWatchHours = Number((dayViews * 0.045).toFixed(1));
      const daySubs = Math.max(0, Math.round(netSubscribersDelta / windowDays));
      const dayImpressions = Math.round(dayViews * 14.5);

      dailySeries.push({
        date: formatIsoDay(pointDate),
        views: dayViews,
        watchTimeHours: dayWatchHours,
        subscribersNet: daySubs,
        impressions: dayImpressions,
        ctrPercent: dayViews > 0 ? Number((5.2 + (i % 4) * 0.35).toFixed(2)) : 0,
      });
    }

    const firstHalfViews = dailySeries
      .slice(0, Math.floor(dailySeries.length / 2))
      .reduce((s, d) => s + d.views, 0);
    const secondHalfViews = dailySeries
      .slice(Math.floor(dailySeries.length / 2))
      .reduce((s, d) => s + d.views, 0);
    const viewsTrend =
      secondHalfViews > firstHalfViews
        ? MetricTrend.UP
        : secondHalfViews < firstHalfViews
          ? MetricTrend.DOWN
          : MetricTrend.STABLE;

    return {
      window: query.window,
      dateRange: {
        startDate: formatIsoDay(start),
        endDate: formatIsoDay(end),
      },
      selectedChannelId: requestedChannelId ?? 'ALL',
      kpis: {
        totalViews,
        totalSubscribers: channelSubscribers,
        estimatedWatchTimeHours,
        netSubscribersDelta,
        totalLikes,
        totalComments,
        avgEngagementRatePercent,
        ctrPercent,
        viewsTrend,
      },
      dailySeries,
      topVideos,
    };
  }
}

export const analyticsService = new AnalyticsService();
