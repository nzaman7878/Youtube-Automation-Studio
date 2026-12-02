import { describe, it, expect, beforeEach } from 'vitest';
import { QueueName } from '@yt-studio/shared';
import {
  JobHandlerRegistry,
  WorkerApplication,
  WorkerQueueMetricsCollector,
  createInMemoryWorkerFactory,
} from '../index.js';

describe('Phase 48: Worker queue observability metrics', () => {
  let collector: WorkerQueueMetricsCollector;

  beforeEach(() => {
    collector = new WorkerQueueMetricsCollector();
  });

  it('computes min/avg/p95/max execution latency, error rates, and bounded latency window per queue', () => {
    for (let i = 1; i <= 20; i += 1) {
      collector.recordSuccess(QueueName.VIDEO_UPLOAD, i * 10);
    }
    collector.recordFailure(
      QueueName.VIDEO_UPLOAD,
      500,
      'YOUTUBE_UNAVAILABLE',
      'Upstream 503',
    );
    collector.recordDeadLetter(QueueName.VIDEO_UPLOAD);

    const uploadMetrics = collector.getQueueMetrics(QueueName.VIDEO_UPLOAD);
    expect(uploadMetrics.processedCount).toBe(21);
    expect(uploadMetrics.succeededCount).toBe(20);
    expect(uploadMetrics.failedCount).toBe(1);
    expect(uploadMetrics.deadLetteredCount).toBe(1);
    expect(uploadMetrics.minDurationMs).toBe(10);
    expect(uploadMetrics.maxDurationMs).toBe(500);
    expect(uploadMetrics.p95DurationMs).toBeGreaterThanOrEqual(190);
    expect(uploadMetrics.lastErrorCode).toBe('YOUTUBE_UNAVAILABLE');
    expect(uploadMetrics.lastErrorMessage).toBe('Upstream 503');
    expect(uploadMetrics.failureRatePercent).toBeGreaterThan(4);
  });

  it('tracks live successes and DLQ failures inside WorkerApplication.getObservabilitySnapshot()', async () => {
    const registry = new JobHandlerRegistry();
    registry.register(QueueName.CHANNEL_SYNC, async (_payload, ctx) => ({
      handled: true,
      queueName: ctx.queueName,
      jobId: ctx.jobId,
      summary: 'Channel sync complete',
      output: { synced: true },
    }));
    registry.register(QueueName.VIDEO_PUBLISH, async () => {
      throw Object.assign(new Error('Invalid video metadata'), {
        code: 'BAD_REQUEST',
        retryable: false,
      });
    });

    const app = new WorkerApplication({
      registry,
      workerFactory: createInMemoryWorkerFactory(),
    });
    app.start([QueueName.CHANNEL_SYNC, QueueName.VIDEO_PUBLISH]);

    const syncWorker = app.getWorker(QueueName.CHANNEL_SYNC);
    await syncWorker?.processNow?.('channel.sync', { workspaceId: 'ws-1' }, 'job-ok-1');

    const finalState = await app.runTrackedAttempts({
      jobId: 'job-dlq-1',
      workspaceId: 'ws-1',
      queueName: QueueName.VIDEO_PUBLISH,
      jobName: 'video.publish',
      payload: { workspaceId: 'ws-1', videoId: 'v-1' },
      maxAttempts: 3,
    });
    expect(finalState.status).toBe('DEAD_LETTER');

    const snapshot = app.getObservabilitySnapshot();
    expect(snapshot.status).toBe('running');
    expect(snapshot.totalProcessed).toBe(2);
    expect(snapshot.totalSucceeded).toBe(1);
    expect(snapshot.totalFailed).toBe(1);
    expect(snapshot.totalDeadLettered).toBe(1);

    const publishQueue = snapshot.queues.find(
      (q) => q.queueName === QueueName.VIDEO_PUBLISH,
    );
    expect(publishQueue?.deadLetteredCount).toBe(1);
    expect(publishQueue?.lastErrorCode).toBe('BAD_REQUEST');

    await app.shutdown('SIGTERM');
  });
});
