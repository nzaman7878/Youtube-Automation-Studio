import { Worker, type Job } from 'bullmq';
import {
  QUEUE_DEFINITIONS,
  QueueName,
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
  }) {
    this.appConfig = options?.appConfig ?? config;
    this.registry = options?.registry ?? createDefaultJobHandlerRegistry();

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
      const handle = this.workerFactory(queueName, def.concurrency, (payload, ctx) =>
        this.registry.dispatch(queueName, payload, ctx),
      );
      this.workers.set(queueName, handle);
    }

    return this.getHealth();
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
