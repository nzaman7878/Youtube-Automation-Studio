import { describe, it, expect } from 'vitest';
import { QueueName } from '@yt-studio/shared';
import {
  InMemoryQueueDriver,
  WorkerCronScheduler,
  WorkerQueueManager,
} from '../index.js';

describe('Phase 44: Worker cron scheduler tick execution', () => {
  it('registers cron tasks, evaluates due intervals, enqueues jobs into WorkerQueueManager, and stops timer cleanly', async () => {
    const queueDriver = new InMemoryQueueDriver();
    const queueManager = new WorkerQueueManager(queueDriver);
    const baseTime = new Date('2026-12-01T12:00:00.000Z');
    const cron = new WorkerCronScheduler(queueManager, () => baseTime);

    const registered = cron.register({
      id: 'cron-publish-sweep',
      workspaceId: 'ws-worker',
      queueName: QueueName.VIDEO_PUBLISH,
      jobName: 'video.dispatch_due',
      cronExpression: '*/5 * * * *',
      timezone: 'UTC',
      payload: { source: 'worker-cron' },
    });

    expect(registered.nextRunAt.toISOString()).toBe('2026-12-01T12:05:00.000Z');

    // Before 12:05 -> no jobs triggered
    const beforeSummary = await cron.tick(new Date('2026-12-01T12:04:59.000Z'));
    expect(beforeSummary.triggered).toHaveLength(0);

    // At 12:05:00Z -> enqueues job and advances nextRunAt to 12:10:00Z
    const hitSummary = await cron.tick(new Date('2026-12-01T12:05:00.000Z'));
    expect(hitSummary.triggered).toHaveLength(1);
    expect(hitSummary.triggered[0]?.nextRunAt).toBe('2026-12-01T12:10:00.000Z');
    expect((await queueManager.getCounts(QueueName.VIDEO_PUBLISH)).waiting).toBe(1);

    // Duplicate queue enqueue with the same jobId deduplicates without duplicating queue entries
    const dupEnqueue = await queueManager.enqueue(
      QueueName.VIDEO_PUBLISH,
      'video.dispatch_due',
      { workspaceId: 'ws-worker' },
      { jobId: hitSummary.triggered[0]?.jobId },
    );
    expect(dupEnqueue.deduplicated).toBe(true);
    expect((await queueManager.getCounts(QueueName.VIDEO_PUBLISH)).waiting).toBe(1);

    cron.start(60_000);
    cron.stop();
    expect(cron.unregister('cron-publish-sweep')).toBe(true);
    expect(cron.list()).toHaveLength(0);
  });
});
