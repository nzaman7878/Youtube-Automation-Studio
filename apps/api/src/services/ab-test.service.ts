import crypto from 'node:crypto';
import {
  ABTestStatus,
  ABTestType,
  AuditAction,
  AuditTarget,
  evaluateABTestSignificance,
  type ABTestSignificanceResult,
  type ABTestVariant,
  type ConcludeABTestInput,
  type CreateABTestInput,
  type ListABTestsQueryInput,
  type RecordVariantMetricsInput,
} from '@yt-studio/shared';
import { BadRequestError, NotFoundError } from '../errors/app-error.js';
import { type IABTestDocument } from '../models/ab-test.model.js';
import {
  abTestRepository,
  type IABTestRepository,
} from '../repositories/ab-test.repository.js';
import {
  channelRepository,
  type IChannelRepository,
} from '../repositories/channel.repository.js';
import {
  videoRepository,
  type IVideoRepository,
} from '../repositories/video.repository.js';
import { auditService, type IAuditService } from './audit.service.js';
import { videoCacheService, type VideoCacheService } from './video-cache.service.js';
import { type WorkspaceAuditContext } from './workspace.service.js';

export interface SerializedABTestResult {
  test: Record<string, unknown>;
  significance: ABTestSignificanceResult;
}

export interface ListABTestsResult {
  tests: SerializedABTestResult[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  summary: {
    total: number;
    running: number;
    draft: number;
    concluded: number;
  };
}

function serializeDocument<T extends { toJSON?: () => unknown }>(doc: T): Record<string, unknown> {
  return (typeof doc.toJSON === 'function' ? doc.toJSON() : doc) as Record<string, unknown>;
}

function toPlainVariant(
  variant: ABTestVariant & { toObject?: () => ABTestVariant },
): ABTestVariant {
  const plain = typeof variant.toObject === 'function' ? variant.toObject() : variant;
  return {
    id: plain.id,
    label: plain.label,
    ...(plain.title !== undefined ? { title: plain.title } : {}),
    ...(plain.thumbnailUrl !== undefined ? { thumbnailUrl: plain.thumbnailUrl } : {}),
    impressions: plain.impressions ?? 0,
    clicks: plain.clicks ?? 0,
    ctrPercent: plain.ctrPercent ?? 0,
    watchTimeMinutes: plain.watchTimeMinutes ?? 0,
    isActive: Boolean(plain.isActive),
    ...(plain.activeSince !== undefined ? { activeSince: plain.activeSince } : {}),
  };
}

function withSignificance(doc: IABTestDocument): SerializedABTestResult {
  const plainVariants = doc.variants.map((v) => toPlainVariant(v));
  return {
    test: serializeDocument(doc),
    significance: evaluateABTestSignificance(
      plainVariants,
      doc.confidenceThresholdPercent,
    ),
  };
}

export class ABTestService {
  private readonly tests: IABTestRepository;
  private readonly channels: IChannelRepository;
  private readonly videos: IVideoRepository;
  private readonly cache: VideoCacheService;
  private readonly audit: IAuditService;

  constructor(deps?: {
    testRepo?: IABTestRepository;
    channelRepo?: IChannelRepository;
    videoRepo?: IVideoRepository;
    videoCache?: VideoCacheService;
    audit?: IAuditService;
  }) {
    this.tests = deps?.testRepo ?? abTestRepository;
    this.channels = deps?.channelRepo ?? channelRepository;
    this.videos = deps?.videoRepo ?? videoRepository;
    this.cache = deps?.videoCache ?? videoCacheService;
    this.audit = deps?.audit ?? auditService;
  }

  private async applyVariantToVideo(
    workspaceId: string,
    test: IABTestDocument,
    variant: ABTestVariant,
  ): Promise<void> {
    const existingVideo = await this.videos.findByIdInWorkspace(
      workspaceId,
      test.videoId,
    );
    if (!existingVideo) {
      return;
    }

    const patchMetadata =
      variant.title &&
      (test.testType === ABTestType.TITLE ||
        test.testType === ABTestType.TITLE_AND_THUMBNAIL)
        ? { ...existingVideo.metadata, title: variant.title }
        : undefined;

    const patchAssets =
      variant.thumbnailUrl &&
      (test.testType === ABTestType.THUMBNAIL ||
        test.testType === ABTestType.TITLE_AND_THUMBNAIL)
        ? { ...existingVideo.assets, thumbnailUrl: variant.thumbnailUrl }
        : undefined;

    const updated = await this.videos.updateUploadSessionState(
      workspaceId,
      test.videoId,
      {
        ...(patchMetadata ? { metadata: patchMetadata } : {}),
        ...(patchAssets ? { assets: patchAssets } : {}),
      },
    );

    if (updated) {
      await this.cache.invalidateVideo(
        workspaceId,
        test.videoId,
        existingVideo.youtubeVideoId,
      );
      await this.cache.setVideo(serializeDocument(updated));
    }
  }

  public async createABTest(
    workspaceId: string,
    input: CreateABTestInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<SerializedABTestResult> {
    const channel = await this.channels.findByIdInWorkspace(
      workspaceId,
      input.channelId,
    );
    if (!channel) {
      throw new NotFoundError('Channel not found in workspace');
    }

    const video = await this.videos.findByIdInWorkspace(workspaceId, input.videoId);
    if (!video) {
      throw new NotFoundError('Video not found in workspace');
    }

    const variants: ABTestVariant[] = input.variants.map((v, idx) => {
      const impressions = v.impressions ?? 0;
      const clicks = v.clicks ?? 0;
      const ctrPercent =
        impressions > 0 ? Number(((clicks / impressions) * 100).toFixed(2)) : 0;

      return {
        id: v.id ?? crypto.randomUUID(),
        label: v.label,
        ...(v.title ? { title: v.title } : {}),
        ...(v.thumbnailUrl ? { thumbnailUrl: v.thumbnailUrl } : {}),
        impressions,
        clicks,
        ctrPercent,
        watchTimeMinutes: v.watchTimeMinutes ?? 0,
        isActive: idx === 0,
      };
    });

    const created = await this.tests.createTest({
      workspaceId,
      channelId: input.channelId,
      videoId: input.videoId,
      testType: input.testType,
      status: ABTestStatus.DRAFT,
      variants,
      rotationIntervalHours: input.rotationIntervalHours ?? 24,
      confidenceThresholdPercent: input.confidenceThresholdPercent ?? 95,
      currentVariantIndex: 0,
    });

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.CREATE,
      targetType: AuditTarget.VIDEO,
      targetId: input.videoId,
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      newState: {
        abTestId: String(created._id),
        testType: created.testType,
        variantCount: created.variants.length,
      },
      metadata: { event: 'AB_TEST_CREATED' },
    });

    return withSignificance(created);
  }

  public async listABTests(
    workspaceId: string,
    query: ListABTestsQueryInput,
  ): Promise<ListABTestsResult> {
    const [pageResult, summarySource] = await Promise.all([
      this.tests.listByWorkspace(workspaceId, query),
      this.tests.listByWorkspace(workspaceId, {
        ...(query.channelId ? { channelId: query.channelId } : {}),
        page: 1,
        limit: 100,
      }),
    ]);

    let running = 0;
    let draft = 0;
    let concluded = 0;
    for (const item of summarySource.data) {
      if (item.status === ABTestStatus.RUNNING) running += 1;
      else if (item.status === ABTestStatus.DRAFT) draft += 1;
      else if (item.status === ABTestStatus.CONCLUDED) concluded += 1;
    }

    return {
      tests: pageResult.data.map((doc) => withSignificance(doc)),
      total: pageResult.total,
      page: pageResult.page,
      limit: pageResult.limit,
      totalPages: pageResult.totalPages,
      summary: {
        total: summarySource.total,
        running,
        draft,
        concluded,
      },
    };
  }

  public async startTest(
    workspaceId: string,
    testId: string,
    auditContext?: WorkspaceAuditContext,
  ): Promise<SerializedABTestResult> {
    const test = await this.tests.findByIdInWorkspace(workspaceId, testId);
    if (!test) {
      throw new NotFoundError('A/B test not found in workspace');
    }
    if (test.status === ABTestStatus.CONCLUDED) {
      throw new BadRequestError('Concluded A/B test cannot be restarted');
    }

    const now = new Date();
    test.status = ABTestStatus.RUNNING;
    test.startedAt = test.startedAt ?? now;
    test.variants = test.variants.map((v, idx) => ({
      ...toPlainVariant(v),
      isActive: idx === test.currentVariantIndex,
      ...(idx === test.currentVariantIndex ? { activeSince: now } : {}),
    }));

    const activeVariant = test.variants[test.currentVariantIndex];
    if (activeVariant) {
      await this.applyVariantToVideo(workspaceId, test, activeVariant);
    }

    const saved = await this.tests.saveTest(test);

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.UPDATE,
      targetType: AuditTarget.VIDEO,
      targetId: test.videoId,
      metadata: {
        event: 'AB_TEST_STARTED',
        abTestId: testId,
        activeVariantId: activeVariant?.id,
      },
    });

    return withSignificance(saved);
  }

  public async rotateVariant(
    workspaceId: string,
    testId: string,
    auditContext?: WorkspaceAuditContext,
  ): Promise<SerializedABTestResult> {
    const test = await this.tests.findByIdInWorkspace(workspaceId, testId);
    if (!test) {
      throw new NotFoundError('A/B test not found in workspace');
    }
    if (test.status !== ABTestStatus.RUNNING) {
      throw new BadRequestError('Only RUNNING A/B tests can rotate variants');
    }

    const nextIndex = (test.currentVariantIndex + 1) % test.variants.length;
    const now = new Date();

    test.currentVariantIndex = nextIndex;
    test.variants = test.variants.map((v, idx) => ({
      ...toPlainVariant(v),
      isActive: idx === nextIndex,
      ...(idx === nextIndex ? { activeSince: now } : {}),
    }));

    const activeVariant = test.variants[nextIndex];
    if (activeVariant) {
      await this.applyVariantToVideo(workspaceId, test, activeVariant);
    }

    const saved = await this.tests.saveTest(test);

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.UPDATE,
      targetType: AuditTarget.VIDEO,
      targetId: test.videoId,
      metadata: {
        event: 'AB_TEST_ROTATED',
        abTestId: testId,
        currentVariantIndex: nextIndex,
        activeVariantId: activeVariant?.id,
      },
    });

    return withSignificance(saved);
  }

  public async recordVariantMetrics(
    workspaceId: string,
    testId: string,
    variantId: string,
    input: RecordVariantMetricsInput,
  ): Promise<SerializedABTestResult> {
    const test = await this.tests.findByIdInWorkspace(workspaceId, testId);
    if (!test) {
      throw new NotFoundError('A/B test not found in workspace');
    }

    const targetIndex = test.variants.findIndex((v) => v.id === variantId);
    if (targetIndex === -1) {
      throw new NotFoundError('Variant not found in A/B test');
    }

    const target = toPlainVariant(test.variants[targetIndex]!);
    const impressions = target.impressions + (input.impressionsDelta ?? 0);
    const clicks = target.clicks + (input.clicksDelta ?? 0);
    const ctrPercent =
      impressions > 0 ? Number(((clicks / impressions) * 100).toFixed(2)) : 0;

    test.variants[targetIndex] = {
      ...target,
      impressions,
      clicks,
      ctrPercent,
      watchTimeMinutes:
        target.watchTimeMinutes + (input.watchTimeMinutesDelta ?? 0),
    };

    const saved = await this.tests.saveTest(test);
    return withSignificance(saved);
  }

  public async concludeTest(
    workspaceId: string,
    testId: string,
    input: ConcludeABTestInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<SerializedABTestResult> {
    const test = await this.tests.findByIdInWorkspace(workspaceId, testId);
    if (!test) {
      throw new NotFoundError('A/B test not found in workspace');
    }

    const plainVariants = test.variants.map((v) => toPlainVariant(v));
    const significance = evaluateABTestSignificance(
      plainVariants,
      test.confidenceThresholdPercent,
    );
    const resolvedWinnerId =
      input.winnerVariantId ?? significance.leadingVariantId ?? plainVariants[0]?.id;
    const winnerIdx = plainVariants.findIndex((v) => v.id === resolvedWinnerId);
    if (winnerIdx === -1) {
      throw new NotFoundError('Winner variant not found in A/B test');
    }

    const now = new Date();
    test.status = ABTestStatus.CONCLUDED;
    test.endedAt = now;
    test.winnerVariantId = resolvedWinnerId;
    test.currentVariantIndex = winnerIdx;
    test.variants = plainVariants.map((v, idx) => ({
      ...v,
      isActive: idx === winnerIdx,
    }));

    const winningVariant = test.variants[winnerIdx]!;
    await this.applyVariantToVideo(workspaceId, test, winningVariant);

    const saved = await this.tests.saveTest(test);

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.PUBLISH,
      targetType: AuditTarget.VIDEO,
      targetId: test.videoId,
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      newState: {
        abTestId: testId,
        winnerVariantId: resolvedWinnerId,
        ctrPercent: winningVariant.ctrPercent,
      },
      metadata: {
        event: 'AB_TEST_CONCLUDED',
        confidencePercent: significance.confidencePercent,
      },
    });

    return withSignificance(saved);
  }
}

export const abTestService = new ABTestService();
