import { describe, expect, it } from 'vitest';
import {
  ABTestType,
  BackoffStrategy,
  CreateABTestRequestSchema,
  QueueName,
  RealtimeEventType,
  buildBullMqRedisOptions,
  buildJobIdempotencyKey,
  canonicalizeForHash,
  classifyJobError,
  computeCompetitorVideoVelocity,
  computeJobBackoffDelayMs,
  computeNextCronRun,
  estimateScriptMetrics,
  evaluateABTestSignificance,
  extractTemplateVariables,
  formatSseComment,
  formatSseFrame,
  inferPromptVariables,
  isValidCronExpression,
  isValidTimeZone,
  parseCronExpression,
  parseRealtimeEventFilter,
  renderPromptString,
  resolveDefaultRetryPolicy,
  validateAssetConstraints,
} from '../../index.js';

describe('@yt-studio/shared domain helpers & guardrails', () => {
  it('builds BullMQ Redis options from rediss:// URLs and host/port fallback', () => {
    const fromTlsUrl = buildBullMqRedisOptions({
      REDIS_URL: 'rediss://user%40prod:p%40ss@redis.internal:6380/2',
      REDIS_HOST: 'localhost',
      REDIS_PORT: 6379,
      REDIS_PASSWORD: '',
    });
    expect(fromTlsUrl).toEqual({
      host: 'redis.internal',
      port: 6380,
      username: 'user@prod',
      password: 'p@ss',
      db: 2,
      tls: {},
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
    });

    const fallback = buildBullMqRedisOptions({
      REDIS_URL: '',
      REDIS_HOST: 'cache.local',
      REDIS_PORT: 6379,
      REDIS_PASSWORD: 'secret',
    });
    expect(fallback).toEqual({
      host: 'cache.local',
      port: 6379,
      password: 'secret',
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
    });
  });

  it('canonicalizes nested objects and generates deterministic job idempotency keys', () => {
    const a = canonicalizeForHash({ b: 1, a: [true, { y: 2, x: 1, z: undefined }] });
    const b = canonicalizeForHash({ a: [true, { x: 1, y: 2 }], b: 1 });
    expect(a).toBe(b);
    expect(
      buildJobIdempotencyKey({
        workspaceId: ' ws-1 ',
        channelId: 'ch-9',
        action: 'publish',
        entityId: 'vid-5',
        windowBucket: '2026-12-16',
      }),
    ).toBe('ws-1:ch-9:publish:vid-5:2026-12-16');
    expect(
      buildJobIdempotencyKey({
        workspaceId: 'ws-1',
        action: 'sync',
        entityId: 'ch-1',
      }),
    ).toBe('ws-1:global:sync:ch-1');
  });

  it('parses cron expressions, validates timezones, and computes future UTC runs', () => {
    const parsed = parseCronExpression('0,30 9-17/2 * 1-6 7');
    expect(parsed.minutes.has(0)).toBe(true);
    expect(parsed.minutes.has(30)).toBe(true);
    expect(parsed.hours.has(9)).toBe(true);
    expect(parsed.daysOfWeek.has(0)).toBe(true);

    expect(isValidCronExpression('@daily')).toBe(true);
    expect(isValidCronExpression('invalid-cron')).toBe(false);
    expect(isValidCronExpression('70 * * * *')).toBe(false);
    expect(isValidTimeZone('UTC')).toBe(true);
    expect(isValidTimeZone('America/New_York')).toBe(true);
    expect(isValidTimeZone('Invalid/Zone_Name')).toBe(false);

    const after = new Date('2026-12-16T10:15:30.000Z');
    const nextHourly = computeNextCronRun('0 * * * *', 'UTC', after);
    expect(nextHourly.toISOString()).toBe('2026-12-16T11:00:00.000Z');
    expect(() => computeNextCronRun('* * * * *', 'Bad/TZ', after)).toThrow();
  });

  it('infers and renders prompt template variables and flags missing required inputs', () => {
    const vars = inferPromptVariables(
      'Channel: {{ channelName }}',
      'Topic: {{topic}} for {{audience}}',
    );
    expect(vars.map((v) => v.name)).toEqual(['channelName', 'topic', 'audience']);
    expect(extractTemplateVariables('Plain text')).toEqual([]);

    const result = renderPromptString(
      'Hello {{channelName}} covering {{topic}} ({{tone}})',
      { channelName: 'AI Lab', tone: undefined },
      [
        { name: 'channelName', required: true },
        { name: 'topic', required: true },
        { name: 'tone', required: false, defaultValue: 'crisp' },
      ],
    );
    expect(result.rendered).toBe('Hello AI Lab covering {{topic}} (crisp)');
    expect(result.missingRequired).toEqual(['topic']);
  });

  it('validates media asset constraints for thumbnails, videos, and captions', () => {
    expect(
      validateAssetConstraints({ kind: 'THUMBNAIL', mimeType: 'image/webp', sizeBytes: 1024 }),
    ).toMatchObject({ valid: false });
    expect(
      validateAssetConstraints({ kind: 'THUMBNAIL', mimeType: 'image/png', sizeBytes: 3 * 1024 * 1024 }),
    ).toMatchObject({ valid: false });
    expect(
      validateAssetConstraints({ kind: 'VIDEO_FILE', mimeType: 'text/plain', sizeBytes: 1024 }),
    ).toMatchObject({ valid: false });
    expect(
      validateAssetConstraints({
        kind: 'VIDEO_FILE',
        mimeType: 'video/mp4',
        sizeBytes: 300 * 1024 * 1024 * 1024,
      }),
    ).toMatchObject({ valid: false });
    expect(
      validateAssetConstraints({
        kind: 'CAPTIONS_SRT',
        mimeType: 'text/plain',
        sizeBytes: 20 * 1024 * 1024,
      }),
    ).toMatchObject({ valid: false });
    expect(
      validateAssetConstraints({ kind: 'THUMBNAIL', mimeType: 'image/jpeg', sizeBytes: 512_000 }),
    ).toEqual({ valid: true });
  });

  it('validates A/B test variant rules and evaluates statistical significance', () => {
    expect(
      CreateABTestRequestSchema.safeParse({
        channelId: 'ch-1',
        videoId: 'vid-1',
        testType: ABTestType.TITLE_AND_THUMBNAIL,
        variants: [{ title: 'A' }, { thumbnailUrl: 'https://cdn.example.com/b.png' }],
      }).success,
    ).toBe(false);

    expect(evaluateABTestSignificance([{ id: 'v1', impressions: 100, clicks: 10 }]).confidencePercent).toBe(0);
    expect(
      evaluateABTestSignificance([
        { id: 'v1', impressions: 20, clicks: 5 },
        { id: 'v2', impressions: 20, clicks: 2 },
      ]).isStatisticallySignificant,
    ).toBe(false);

    const sig = evaluateABTestSignificance([
      { id: 'v1', impressions: 2000, clicks: 260 },
      { id: 'v2', impressions: 2000, clicks: 120 },
    ]);
    expect(sig.leadingVariantId).toBe('v1');
    expect(sig.confidencePercent).toBe(99);
    expect(sig.isStatisticallySignificant).toBe(true);
    expect(sig.liftPercent).toBeGreaterThan(100);
  });

  it('computes retry policies, exponential/fixed backoff delays, error classification, and SSE frames', () => {
    const policy = resolveDefaultRetryPolicy(QueueName.VIDEO_PUBLISH, { jitter: false });
    expect(computeJobBackoffDelayMs(1, policy)).toBe(policy.baseDelayMs);
    expect(computeJobBackoffDelayMs(3, policy)).toBe(
      Math.min(policy.maxDelayMs, policy.baseDelayMs * 4),
    );
    expect(
      computeJobBackoffDelayMs(2, {
        backoffStrategy: BackoffStrategy.FIXED,
        baseDelayMs: 500,
        maxDelayMs: 1000,
        jitter: true,
      }, () => 1),
    ).toBe(500);
    expect(
      computeJobBackoffDelayMs(1, {
        backoffStrategy: BackoffStrategy.FIXED,
        baseDelayMs: 0,
        maxDelayMs: 1000,
        jitter: false,
      }),
    ).toBe(0);

    expect(classifyJobError(Object.assign(new Error('bad input'), { code: 'VALIDATION_ERROR' })).retryable).toBe(false);
    expect(classifyJobError(Object.assign(new Error('denied'), { statusCode: 403 })).retryable).toBe(false);
    expect(classifyJobError(new Error('transient timeout')).retryable).toBe(true);
    expect(classifyJobError('string failure')).toEqual({
      message: 'string failure',
      code: 'WORKER_EXECUTION_ERROR',
      retryable: true,
    });

    const sse = formatSseFrame({
      id: 'evt-1\n',
      workspaceId: 'ws-1',
      type: RealtimeEventType.JOB_COMPLETED,
      timestamp: '2026-12-16T00:00:00.000Z',
      data: { ok: true },
    });
    expect(sse).toContain('id: evt-1\n');
    expect(sse).toContain(`event: ${RealtimeEventType.JOB_COMPLETED}\n`);
    expect(formatSseComment('ping\n')).toBe(': ping \n\n');
    const parsedFilter = parseRealtimeEventFilter(
      `${RealtimeEventType.JOB_COMPLETED},INVALID_EVT`,
    );
    expect(parsedFilter?.has(RealtimeEventType.JOB_COMPLETED)).toBe(true);
    expect(parseRealtimeEventFilter('   ')).toBeUndefined();

    expect(
      computeCompetitorVideoVelocity({
        views: 1200,
        publishedAt: '2026-12-16T00:00:00.000Z',
        now: new Date('2026-12-16T12:00:00.000Z'),
      }),
    ).toBe(100);

    expect(
      estimateScriptMetrics({
        openingHook: 'Stop wasting YouTube quota today.',
        sections: [{ spokenScript: 'Use caching and Redis counters.' }],
        closingCta: 'Subscribe for part two.',
      }),
    ).toEqual({
      wordCount: 14,
      estimatedDurationSeconds: 10,
    });
  });
});
