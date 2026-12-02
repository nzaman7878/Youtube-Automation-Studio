import { Worker, type Job } from 'bullmq';
import {
  QUEUE_DEFINITIONS,
  QueueName,
  classifyJobError,
  type AppConfig,
  type BullMqRedisConnectionConfig,
} from '@yt-studio/shared';
import { config } from './config.js';
import { getWorkerRedisOptions } from './connection.js';
import {
  createDefaultJobHandlerRegistry,
  type JobExecutionResult,
  type JobHandlerRegistry,
  type WorkerJobContext,
} from './handlers/job-handler.registry.js';
import {
  BullMqQueueDriver,
  InMemoryQueueDriver,
  WorkerQueueManager,
} from './queues/queue-manager.js';
import {
  InMemoryJobStatusTracker,
  type IJobStatusTracker,
  type TrackedWorkerJobState,
} from './tracking/job-tracker.js';
import {
  WorkerQueueMetricsCollector,
  type WorkerObservabilitySnapshot,
} from './observability/queue-metrics.js';

export type WorkerProcessor = (
  payload: unknown,
  context: WorkerJobContext,
) => Promise<JobExecutionResult>;

export interface ManagedWorkerHandle {
  queueName: QueueName;
  concurrency: number;
  isRunning(): boolean;
  close(): Promise<void>;
  processNow?(jobName: string, payload: unknown, jobId?: string): Promise<JobExecutionResult>;
}

export type WorkerHandleFactory = (
  queueName: QueueName,
  concurrency: number,
  processor: WorkerProcessor,
) => ManagedWorkerHandle;

export interface WorkerHealthSnapshot {
  status: 'running' | 'stopped';
  environment: AppConfig['NODE_ENV'];
  uptimeMs: number;
  activeWorkers: Array<{
    queueName: QueueName;
    concurrency: number;
    running: boolean;
  }>;
  redis: {
    host: string;
    port: number;
  };
}

/**
 * Creates a live BullMQ Worker runtime bound to Redis blocking sockets.
 */
export function createBullMqWorkerFactory(
  connection: BullMqRedisConnectionConfig = getWorkerRedisOptions(),
): WorkerHandleFactory {
  return (queueName, concurrency, processor) => {
    const worker = new Worker(
      queueName,
      async (job: Job) => {
        const ctx: WorkerJobContext = {
          jobId: job.id ?? 'unknown',
          queueName,
          jobName: job.name,
          attemptsMade: job.attemptsMade,
          timestamp: job.timestamp,
        };
        return processor(job.data, ctx);
      },
      {
        connection,
        concurrency,
      },
    );

    worker.on('error', (err) => {
      console.error(`[worker:${queueName}] BullMQ error:`, err.message);
    });

    return {
      queueName,
      concurrency,
      isRunning: () => worker.isRunning(),
      close: () => worker.close(),
    };
  };
}

/**
 * Deterministic in-process worker runtime for offline tests and verification.
 */
export function createInMemoryWorkerFactory(): WorkerHandleFactory {
  return (queueName, concurrency, processor) => {
    let running = true;
    let seq = 0;

    return {
      queueName,
      concurrency,
      isRunning: () => running,
      close: async () => {
        running = false;
      },
      processNow: async (jobName, payload, jobId) => {
        if (!running) {
          throw new Error(`Worker for queue '${queueName}' is closed`);
        }
        seq += 1;
        return processor(payload, {
          jobId: jobId ?? `inline-${queueName}-${seq}`,
          queueName,
          jobName,
          attemptsMade: 1,
          timestamp: Date.now(),
        });
      },
    };
  };
}

export class WorkerApplication {
  private readonly appConfig: Pick<
    AppConfig,
    'NODE_ENV' | 'REDIS_URL' | 'REDIS_HOST' | 'REDIS_PORT' | 'REDIS_PASSWORD'
  >;
  private readonly registry: JobHandlerRegistry;
  private readonly queueManager: WorkerQueueManager;
  private readonly workerFactory: WorkerHandleFactory;
  private readonly tracker: IJobStatusTracker;
  private readonly metrics: WorkerQueueMetricsCollector;
  private readonly workers = new Map<QueueName, ManagedWorkerHandle>();
  private startedAtMs: number | null = null;
  private shuttingDown = false;

  constructor(options?: {
    appConfig?: Pick<
      AppConfig,
      'NODE_ENV' | 'REDIS_URL' | 'REDIS_HOST' | 'REDIS_PORT' | 'REDIS_PASSWORD'
    >;
    registry?: JobHandlerRegistry;
    queueManager?: WorkerQueueManager;
    workerFactory?: WorkerHandleFactory;
    tracker?: IJobStatusTracker;
    metrics?: WorkerQueueMetricsCollector;
  }) {
    this.appConfig = options?.appConfig ?? config;
    this.registry = options?.registry ?? createDefaultJobHandlerRegistry();
    this.tracker = options?.tracker ?? new InMemoryJobStatusTracker();
    this.metrics = options?.metrics ?? new WorkerQueueMetricsCollector();

    const isTestEnv = this.appConfig.NODE_ENV === 'test';
    const redisOptions = getWorkerRedisOptions(this.appConfig);

    this.queueManager =
      options?.queueManager ??
      new WorkerQueueManager(
        isTestEnv ? new InMemoryQueueDriver() : new BullMqQueueDriver(redisOptions),
      );

    this.workerFactory =
      options?.workerFactory ??
      (isTestEnv ? createInMemoryWorkerFactory() : createBullMqWorkerFactory(redisOptions));
  }

  public getRegistry(): JobHandlerRegistry {
    return this.registry;
  }

  public getQueueManager(): WorkerQueueManager {
    return this.queueManager;
  }

  public getTracker(): IJobStatusTracker {
    return this.tracker;
  }

  public getWorker(queueName: QueueName): ManagedWorkerHandle | undefined {
    return this.workers.get(queueName);
  }

  public start(queues: QueueName[] = this.registry.listRegisteredQueues()): WorkerHealthSnapshot {
    if (this.startedAtMs !== null) {
      return this.getHealth();
    }

    this.shuttingDown = false;
    this.startedAtMs = Date.now();

    for (const queueName of queues) {
      if (!this.registry.has(queueName)) {
        throw new Error(`Cannot start worker for unregistered queue '${queueName}'`);
      }

      const def = QUEUE_DEFINITIONS[queueName];
      const handle = this.workerFactory(queueName, def.concurrency, async (payload, ctx) => {
        const startedAt = Date.now();
        const attemptNumber = Math.max(1, ctx.attemptsMade);
        await this.tracker.markActive(ctx.jobId, attemptNumber);

        try {
          const result = await this.registry.dispatch(queueName, payload, {
            ...ctx,
            reportProgress: async (percent, message) => {
              await this.tracker.reportProgress(ctx.jobId, percent, message);
            },
          });
          const durationMs = Date.now() - startedAt;
          await this.tracker.markCompleted(ctx.jobId, result.output, durationMs);
          this.metrics.recordSuccess(queueName, durationMs);
          return result;
        } catch (err) {
          const durationMs = Date.now() - startedAt;
          const classified = classifyJobError(err);
          await this.tracker.recordFailure(ctx.jobId, err, attemptNumber, durationMs);
          this.metrics.recordFailure(
            queueName,
            durationMs,
            classified.code,
            classified.message,
          );
          throw err;
        }
      });
      this.workers.set(queueName, handle);
    }

    return this.getHealth();
  }

  /**
   * Executes an enqueued job through registered handlers with retry backoff,
   * lifecycle tracking, and automatic Dead-Letter Queue (DLQ) escalation on terminal failure.
   */
  public async runTrackedAttempts(params: {
    jobId: string;
    workspaceId: string;
    queueName: QueueName;
    jobName: string;
    payload: Record<string, unknown>;
    maxAttempts?: number;
    baseDelayMs?: number;
    sleepFn?: (ms: number) => Promise<void>;
    onDeadLetter?: (dlqPayload: Record<string, unknown>) => Promise<void> | void;
  }): Promise<TrackedWorkerJobState> {
    await this.tracker.registerJob({
      jobId: params.jobId,
      workspaceId: params.workspaceId,
      queueName: params.queueName,
      jobName: params.jobName,
      retryPolicy: {
        ...(params.maxAttempts !== undefined ? { maxAttempts: params.maxAttempts } : {}),
        ...(params.baseDelayMs !== undefined ? { baseDelayMs: params.baseDelayMs } : {}),
      },
    });

    const sleep = params.sleepFn ?? (async () => {});
    let attempt = 1;
    let terminalFailure = false;

    while (true) {
      const startedAt = Date.now();
      await this.tracker.markActive(params.jobId, attempt);
      try {
        const res = await this.registry.dispatch(params.queueName, params.payload, {
          jobId: params.jobId,
          queueName: params.queueName,
          jobName: params.jobName,
          attemptsMade: attempt,
          timestamp: startedAt,
          reportProgress: async (percent, message) => {
            await this.tracker.reportProgress(params.jobId, percent, message);
          },
        });
        const durationMs = Date.now() - startedAt;
        await this.tracker.markCompleted(params.jobId, res.output, durationMs);
        this.metrics.recordSuccess(params.queueName, durationMs);
        break;
      } catch (err) {
        const durationMs = Date.now() - startedAt;
        const classified = classifyJobError(err);
        const outcome = await this.tracker.recordFailure(
          params.jobId,
          err,
          attempt,
          durationMs,
        );
        this.metrics.recordFailure(
          params.queueName,
          durationMs,
          classified.code,
          classified.message,
        );
        if (!outcome.willRetry) {
          terminalFailure = true;
          const stateBeforeDlq = await this.tracker.getJobState(params.jobId);
          const dlqPayload: Record<string, unknown> = {
            workspaceId: params.workspaceId,
            originalJobId: params.jobId,
            originalQueue: params.queueName,
            originalJobName: params.jobName,
            payload: params.payload,
            errorMessage: classified.message,
            errorCode: classified.code,
            retryable: classified.retryable,
            attemptsMade: attempt,
            attemptLogs: stateBeforeDlq?.attemptLogs ?? [],
            deadLetteredAt: new Date().toISOString(),
          };
          await this.queueManager.enqueue(
            QueueName.DEAD_LETTER,
            `dlq.${params.queueName}`,
            dlqPayload,
          );
          await this.tracker.markDeadLettered(params.jobId);
          this.metrics.recordDeadLetter(params.queueName);
          if (params.onDeadLetter) {
            await params.onDeadLetter(dlqPayload);
          }
          break;
        }
        if (outcome.delayMs && outcome.delayMs > 0) {
          await sleep(outcome.delayMs);
        }
        attempt += 1;
      }
    }

    const finalState = await this.tracker.getJobState(params.jobId);
    if (!finalState) {
      throw new Error(`Tracked job state missing for '${params.jobId}'`);
    }
    if (terminalFailure) {
      return finalState;
    }
    return finalState;
  }

  public getHealth(): WorkerHealthSnapshot {
    const redis = getWorkerRedisOptions(this.appConfig);
    const activeWorkers = Array.from(this.workers.values()).map((handle) => ({
      queueName: handle.queueName,
      concurrency: handle.concurrency,
      running: handle.isRunning(),
    }));

    return {
      status: this.startedAtMs !== null && !this.shuttingDown ? 'running' : 'stopped',
      environment: this.appConfig.NODE_ENV,
      uptimeMs: this.startedAtMs !== null ? Math.max(0, Date.now() - this.startedAtMs) : 0,
      activeWorkers,
      redis: {
        host: redis.host,
        port: redis.port,
      },
    };
  }

  public getMetricsCollector(): WorkerQueueMetricsCollector {
    return this.metrics;
  }

  public getObservabilitySnapshot(): WorkerObservabilitySnapshot {
    const health = this.getHealth();
    return this.metrics.getSnapshot(health.status, health.uptimeMs);
  }

  public async shutdown(signal = 'SIGTERM'): Promise<void> {
    if (this.shuttingDown || this.startedAtMs === null) {
      return;
    }

    this.shuttingDown = true;
    console.log(`[worker] Graceful shutdown triggered (${signal}); closing active workers...`);

    try {
      await Promise.all(Array.from(this.workers.values()).map((w) => w.close()));
      this.workers.clear();
      await this.queueManager.close();
    } finally {
      this.startedAtMs = null;
      this.shuttingDown = false;
    }
  }
}
