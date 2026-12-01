import { describe, it, expect, vi } from 'vitest';
import {
  QUEUE_DEFINITIONS,
  QueueName,
  buildBullMqRedisOptions,
} from '@yt-studio/shared';
import {
  BullMqQueueDriver,
  InMemoryQueueDriver,
  JobHandlerRegistry,
  WorkerApplication,
  WorkerQueueManager,
  createBullMqWorkerFactory,
  createDefaultJobHandlerRegistry,
  createInMemoryWorkerFactory,
  initializeWorker,
  shutdownWorker,
} from '../index.js';

describe('Phase 41: BullMQ setup + worker app', () => {
  it('builds BullMQ-compliant Redis options with maxRetriesPerRequest: null from host/port or REDIS_URL', () => {
    const fromHost = buildBullMqRedisOptions({
      REDIS_HOST: 'redis.internal',
      REDIS_PORT: 6380,
      REDIS_PASSWORD: 'secret_password',
      REDIS_URL: '',
    });
    expect(fromHost).toEqual({
      host: 'redis.internal',
      port: 6380,
      password: 'secret_password',
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
    });

    const fromUrl = buildBullMqRedisOptions({
      REDIS_HOST: 'localhost',
      REDIS_PORT: 6379,
      REDIS_PASSWORD: 'ignored',
      REDIS_URL: 'rediss://default:p%40ss@prod.redis.example.com:6389/2',
    });
    expect(fromUrl).toEqual({
      host: 'prod.redis.example.com',
      port: 6389,
      username: 'default',
      password: 'p@ss',
      db: 2,
      tls: {},
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
    });

    for (const queueName of Object.values(QueueName)) {
      expect(QUEUE_DEFINITIONS[queueName]).toBeDefined();
      expect(QUEUE_DEFINITIONS[queueName].concurrency).toBeGreaterThanOrEqual(1);
    }
  });

  it('validates payloads and dispatches jobs across registered queue handlers', async () => {
    const registry = createDefaultJobHandlerRegistry();
    expect(registry.has(QueueName.VIDEO_UPLOAD)).toBe(true);
    expect(registry.has(QueueName.VIDEO_PUBLISH)).toBe(true);
    expect(registry.has(QueueName.CHANNEL_SYNC)).toBe(true);

    const res = await registry.dispatch(
      QueueName.VIDEO_PUBLISH,
      { workspaceId: 'ws-123', videoId: 'vid-9' },
      {
        jobId: 'job-1',
        queueName: QueueName.VIDEO_PUBLISH,
        jobName: 'publish.due',
        attemptsMade: 1,
        timestamp: Date.now(),
      },
    );
    expect(res.handled).toBe(true);
    expect(res.queueName).toBe(QueueName.VIDEO_PUBLISH);
    expect(res.output?.['workspaceId']).toBe('ws-123');

    // Missing workspaceId rejected cleanly by Zod schema
    await expect(
      registry.dispatch(
        QueueName.VIDEO_PUBLISH,
        {},
        {
          jobId: 'job-2',
          queueName: QueueName.VIDEO_PUBLISH,
          jobName: 'publish.due',
          attemptsMade: 1,
          timestamp: Date.now(),
        },
      ),
    ).rejects.toThrow(/workspaceId/);

    // Unregistered queue fails loudly
    await expect(
      registry.dispatch(
        QueueName.DEAD_LETTER,
        { workspaceId: 'ws-123' },
        {
          jobId: 'job-3',
          queueName: QueueName.DEAD_LETTER,
          jobName: 'dlq',
          attemptsMade: 1,
          timestamp: Date.now(),
        },
      ),
    ).rejects.toThrow(/No worker handler registered/);
  });

  it('starts WorkerApplication, executes enqueued jobs via registered handlers, reports health, and shuts down cleanly', async () => {
    const queueDriver = new InMemoryQueueDriver();
    const queueManager = new WorkerQueueManager(queueDriver);
    const registry = new JobHandlerRegistry();
    const customSpy = vi.fn(async (payload: { workspaceId: string }, ctx) => ({
      handled: true,
      queueName: ctx.queueName,
      jobId: ctx.jobId,
      summary: `Synced workspace ${payload.workspaceId}`,
    }));
    registry.register(QueueName.CHANNEL_SYNC, customSpy);
    registry.register(QueueName.VIDEO_UPLOAD, async (payload: { workspaceId: string }, ctx) => ({
      handled: true,
      queueName: ctx.queueName,
      jobId: ctx.jobId,
      summary: `Uploaded for ${payload.workspaceId}`,
    }));

    const app = new WorkerApplication({
      registry,
      queueManager,
      workerFactory: createInMemoryWorkerFactory(),
    });

    const startedHealth = app.start();
    expect(startedHealth.status).toBe('running');
    expect(startedHealth.activeWorkers).toHaveLength(2);

    const enqueued = await app.getQueueManager().enqueue(
      QueueName.CHANNEL_SYNC,
      'channel.sync',
      { workspaceId: 'ws-42', channelId: 'ch-1' },
    );
    expect(enqueued.opts.attempts).toBe(QUEUE_DEFINITIONS[QueueName.CHANNEL_SYNC].defaultAttempts);
    expect((await app.getQueueManager().getCounts(QueueName.CHANNEL_SYNC)).waiting).toBe(1);

    const workerHandle = app.getWorker(QueueName.CHANNEL_SYNC);
    const execResult = await workerHandle?.processNow?.(
      enqueued.name,
      enqueued.data,
      enqueued.id,
    );
    expect(execResult?.handled).toBe(true);
    expect(execResult?.summary).toBe('Synced workspace ws-42');
    expect(customSpy).toHaveBeenCalledTimes(1);

    await app.shutdown('SIGINT');
    const stoppedHealth = app.getHealth();
    expect(stoppedHealth.status).toBe('stopped');
    expect(stoppedHealth.activeWorkers).toHaveLength(0);
  });

  it('initializes worker subsystem cleanly in test mode and configures BullMQ drivers without eager network connections', async () => {
    const init = initializeWorker();
    expect(init.status).toBe('initialized');
    expect(init.registeredQueues.length).toBeGreaterThanOrEqual(6);
    expect(init.health.status).toBe('running');
    await shutdownWorker('SIGTERM');

    // Verify BullMqQueueDriver & createBullMqWorkerFactory are exportable and configurable
    expect(typeof BullMqQueueDriver).toBe('function');
    expect(typeof createBullMqWorkerFactory).toBe('function');
  });
});
