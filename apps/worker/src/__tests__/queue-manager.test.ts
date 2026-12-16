import { describe, expect, it, vi } from 'vitest';
import { QueueName } from '@yt-studio/shared';
import {
  BullMqQueueDriver,
  InMemoryQueueDriver,
  WorkerQueueManager,
} from '../queues/queue-manager.js';

describe('@yt-studio/worker queue-manager', () => {
  it('enqueues, deduplicates, counts, and closes in InMemoryQueueDriver + WorkerQueueManager', async () => {
    const driver = new InMemoryQueueDriver();
    const manager = new WorkerQueueManager(driver);

    const first = await manager.enqueue(
      QueueName.CHANNEL_SYNC,
      'sync',
      { channelId: 'ch-1' },
      { jobId: 'dedupe-1' },
    );
    expect(first.deduplicated).toBeUndefined();

    const dup = await manager.enqueue(
      QueueName.CHANNEL_SYNC,
      'sync',
      { channelId: 'ch-1' },
      { jobId: 'dedupe-1' },
    );
    expect(dup.deduplicated).toBe(true);
    expect(driver.getJobs(QueueName.CHANNEL_SYNC)).toHaveLength(1);
    expect(manager.listQueueNames()).toEqual([QueueName.CHANNEL_SYNC]);
    await expect(manager.getCounts(QueueName.CHANNEL_SYNC)).resolves.toMatchObject({ waiting: 1 });

    await manager.close();
    expect(manager.listQueueNames()).toEqual([]);
  });

  it('delegates enqueue, counts, queue caching, and close cleanly on BullMqQueueDriver', async () => {
    const driver = new BullMqQueueDriver({
      host: 'localhost',
      port: 6379,
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
    });

    const add = vi.fn().mockResolvedValue({ id: 'job-99', name: 'publish', timestamp: Date.now() });
    const getJobCounts = vi.fn().mockResolvedValue({
      waiting: 2,
      active: 1,
      completed: 5,
      failed: 0,
      delayed: 1,
    });
    const close = vi.fn().mockResolvedValue(undefined);

    const q = driver.getOrCreateQueue(QueueName.VIDEO_PUBLISH);
    expect(driver.getOrCreateQueue(QueueName.VIDEO_PUBLISH)).toBe(q);
    (q as unknown as { add: typeof add; getJobCounts: typeof getJobCounts; close: typeof close }).add = add;
    (q as unknown as { getJobCounts: typeof getJobCounts }).getJobCounts = getJobCounts;
    (q as unknown as { close: typeof close }).close = close;

    const enqueued = await driver.enqueue(QueueName.VIDEO_PUBLISH, 'publish', { videoId: 'v1' });
    expect(enqueued.id).toBe('job-99');
    expect(driver.listQueueNames()).toEqual([QueueName.VIDEO_PUBLISH]);

    await expect(driver.getCounts(QueueName.VIDEO_PUBLISH)).resolves.toEqual({
      waiting: 2,
      active: 1,
      completed: 5,
      failed: 0,
      delayed: 1,
    });

    await driver.close();
    expect(close).toHaveBeenCalledTimes(1);
    expect(driver.listQueueNames()).toEqual([]);
  });
});
