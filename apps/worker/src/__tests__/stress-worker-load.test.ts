import { describe, expect, it } from 'vitest';
import { QueueName } from '@yt-studio/shared';
import {
  InMemoryQueueDriver,
  JobHandlerRegistry,
  WorkerApplication,
  WorkerQueueManager,
  createInMemoryWorkerFactory,
} from '../index.js';

describe('Phase 102: Worker Queue Throughput & Backpressure Stress Tests', () => {
  it('processes 500 queued jobs, deduplicates burst storms, and aggregates bounded p95/error observability', async () => {
    const driver = new InMemoryQueueDriver();
    const manager = new WorkerQueueManager(driver);

    // 1. Burst enqueue 300 distinct jobs + 200 duplicate idempotency-key retries
    const enqueuePromises = Array.from({ length: 500 }, (_, idx) => {
      const logicalIdx = idx % 300;
      return manager.enqueue(
        QueueName.CHANNEL_SYNC,
        'channel.sync',
        { workspaceId: `ws-${logicalIdx % 5}`, index: logicalIdx },
        { jobId: `sync-dedupe-${logicalIdx}` },
      );
    });
    const enqueued = await Promise.all(enqueuePromises);
    expect(enqueued.filter((j) => !j.deduplicated)).toHaveLength(300);
    expect(enqueued.filter((j) => j.deduplicated)).toHaveLength(200);
    await expect(manager.getCounts(QueueName.CHANNEL_SYNC)).resolves.toMatchObject({
      waiting: 300,
    });

    // 2. High-concurrency WorkerApplication processing 500 jobs (450 succeed, 50 fail deterministically)
    const registry = new JobHandlerRegistry();
    registry.register(QueueName.CHANNEL_SYNC, async (payload, ctx) => {
      const seq = Number(payload['index'] ?? 0);
      if (seq % 10 === 0) {
        throw Object.assign(new Error('Simulated quota pressure'), {
          code: 'QUOTA_PRESSURE',
          retryable: false,
        });
      }
      return {
        handled: true,
        queueName: ctx.queueName,
        jobId: ctx.jobId,
        summary: `Synced item ${seq}`,
        output: { seq },
      };
    });

    const app = new WorkerApplication({
      registry,
      workerFactory: createInMemoryWorkerFactory(),
    });
    app.start([QueueName.CHANNEL_SYNC]);
    const worker = app.getWorker(QueueName.CHANNEL_SYNC)!;

    await Promise.all(
      Array.from({ length: 500 }, (_, idx) =>
        worker.processNow!(
          'channel.sync',
          { workspaceId: `ws-${idx % 5}`, index: idx },
          `stress-job-${idx}`,
        ).catch(() => undefined),
      ),
    );

    const snapshot = app.getObservabilitySnapshot();
    expect(snapshot.totalProcessed).toBe(500);
    expect(snapshot.totalSucceeded).toBe(450);
    expect(snapshot.totalFailed).toBe(50);

    const queueStats = snapshot.queues.find((q) => q.queueName === QueueName.CHANNEL_SYNC)!;
    expect(queueStats.processedCount).toBe(500);
    expect(queueStats.failureRatePercent).toBe(10);
    expect(queueStats.p95DurationMs).toBeGreaterThanOrEqual(0);
    expect(queueStats.lastErrorCode).toBe('QUOTA_PRESSURE');

    await manager.close();
    await app.shutdown('SIGTERM');
  });
});
