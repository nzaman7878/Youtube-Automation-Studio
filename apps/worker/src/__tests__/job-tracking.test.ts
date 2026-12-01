import { describe, it, expect, vi } from 'vitest';
import { JobStatus, QueueName } from '@yt-studio/shared';
import {
  InMemoryJobStatusTracker,
  JobHandlerRegistry,
  NonRetryableWorkerError,
  WorkerApplication,
} from '../index.js';

describe('Phase 42: Worker job status tracking & retry execution', () => {
  it('tracks progress updates, retries transient failures with exponential backoff, and reaches COMPLETED', async () => {
    const registry = new JobHandlerRegistry();
    const sleepCalls: number[] = [];
    let attemptSeen = 0;

    registry.register<{ workspaceId: string }>(
      QueueName.VIDEO_UPLOAD,
      async (_payload, ctx) => {
        attemptSeen += 1;
        await ctx.reportProgress?.(40, `Chunk attempt ${ctx.attemptsMade}`);
        if (ctx.attemptsMade < 3) {
          throw new Error('Upstream ECONNRESET while uploading chunk');
        }
        await ctx.reportProgress?.(90, 'Finalizing video');
        return {
          handled: true,
          queueName: ctx.queueName,
          jobId: ctx.jobId,
          summary: 'Upload finished cleanly',
          output: { youtubeVideoId: 'ytDone_0001' },
        };
      },
    );

    const tracker = new InMemoryJobStatusTracker({ randomFn: () => 1 });
    const app = new WorkerApplication({ registry, tracker });

    const finalState = await app.runTrackedAttempts({
      jobId: 'track-job-1',
      workspaceId: 'ws-alpha',
      queueName: QueueName.VIDEO_UPLOAD,
      jobName: 'video.upload',
      payload: { workspaceId: 'ws-alpha' },
      maxAttempts: 4,
      baseDelayMs: 500,
      sleepFn: async (ms) => {
        sleepCalls.push(ms);
      },
    });

    expect(attemptSeen).toBe(3);
    // attempt 1 -> 500ms, attempt 2 -> 1000ms (with deterministic jitter=1 => 100%)
    expect(sleepCalls).toEqual([500, 1000]);
    expect(finalState.status).toBe(JobStatus.COMPLETED);
    expect(finalState.progressPercent).toBe(100);
    expect(finalState.result).toEqual({ youtubeVideoId: 'ytDone_0001' });
    expect(finalState.attemptLogs).toHaveLength(3);
    expect(finalState.attemptLogs[0]?.status).toBe('FAILED');
    expect(finalState.attemptLogs[1]?.status).toBe('FAILED');
    expect(finalState.attemptLogs[2]?.status).toBe('SUCCEEDED');
  });

  it('aborts retries immediately on NonRetryableWorkerError and transitions to terminal FAILED', async () => {
    const registry = new JobHandlerRegistry();
    const sleepSpy = vi.fn(async () => {});
    let executions = 0;

    registry.register(QueueName.VIDEO_PUBLISH, async () => {
      executions += 1;
      throw new NonRetryableWorkerError('Missing OAuth refresh token', 'OAUTH_TOKEN_REVOKED');
    });

    const app = new WorkerApplication({ registry });
    const finalState = await app.runTrackedAttempts({
      jobId: 'track-job-2',
      workspaceId: 'ws-beta',
      queueName: QueueName.VIDEO_PUBLISH,
      jobName: 'video.publish',
      payload: { workspaceId: 'ws-beta' },
      maxAttempts: 5,
      baseDelayMs: 1000,
      sleepFn: sleepSpy,
    });

    expect(executions).toBe(1);
    expect(sleepSpy).not.toHaveBeenCalled();
    expect(finalState.status).toBe(JobStatus.DEAD_LETTER);
    expect(finalState.lastErrorCode).toBe('OAUTH_TOKEN_REVOKED');
    expect(finalState.attemptLogs).toHaveLength(1);
    expect(finalState.attemptLogs[0]?.retryable).toBe(false);
    expect((await app.getQueueManager().getCounts(QueueName.DEAD_LETTER)).waiting).toBe(1);
  });

  it('transitions to DEAD_LETTER once maxAttempts are exhausted on persistent transient errors', async () => {
    const registry = new JobHandlerRegistry();
    let executions = 0;

    registry.register(QueueName.CHANNEL_SYNC, async () => {
      executions += 1;
      throw new Error('HTTP 503 Service Unavailable');
    });

    const dlqAlerts: Array<Record<string, unknown>> = [];
    const app = new WorkerApplication({ registry });
    const finalState = await app.runTrackedAttempts({
      jobId: 'track-job-3',
      workspaceId: 'ws-gamma',
      queueName: QueueName.CHANNEL_SYNC,
      jobName: 'channel.sync',
      payload: { workspaceId: 'ws-gamma' },
      maxAttempts: 2,
      baseDelayMs: 100,
      onDeadLetter: (dlq) => {
        dlqAlerts.push(dlq);
      },
    });

    expect(executions).toBe(2);
    expect(finalState.status).toBe(JobStatus.DEAD_LETTER);
    expect(finalState.attemptsMade).toBe(2);
    expect(finalState.nextRetryAt).toBeUndefined();
    expect(finalState.attemptLogs).toHaveLength(2);
    expect(dlqAlerts).toHaveLength(1);
    expect(dlqAlerts[0]?.['originalQueue']).toBe(QueueName.CHANNEL_SYNC);
    expect((await app.getQueueManager().getCounts(QueueName.DEAD_LETTER)).waiting).toBe(1);
  });
});
