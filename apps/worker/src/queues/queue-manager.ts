import { Queue, type JobsOptions } from 'bullmq';
import {
  QUEUE_DEFINITIONS,
  QueueName,
  type BullMqRedisConnectionConfig,
} from '@yt-studio/shared';
import { getWorkerRedisOptions } from '../connection.js';

export interface EnqueuedJobDescriptor {
  id: string;
  queueName: QueueName;
  name: string;
  data: Record<string, unknown>;
  opts: JobsOptions;
  enqueuedAt: Date;
  deduplicated?: boolean;
}

export interface QueueCountsSnapshot {
  waiting: number;
  active: number;
  completed: number;
  failed: number;
  delayed: number;
}

export interface IQueueDriver {
  enqueue(
    queueName: QueueName,
    jobName: string,
    data: Record<string, unknown>,
    opts?: JobsOptions,
  ): Promise<EnqueuedJobDescriptor>;
  getCounts(queueName: QueueName): Promise<QueueCountsSnapshot>;
  listQueueNames(): QueueName[];
  close(): Promise<void>;
}

/**
 * Deterministic in-process queue backend used during `NODE_ENV=test` or dry-run tooling.
 */
export class InMemoryQueueDriver implements IQueueDriver {
  private readonly jobsByQueue = new Map<QueueName, EnqueuedJobDescriptor[]>();
  private sequence = 0;

  public async enqueue(
    queueName: QueueName,
    jobName: string,
    data: Record<string, unknown>,
    opts: JobsOptions = {},
  ): Promise<EnqueuedJobDescriptor> {
    const existing = this.jobsByQueue.get(queueName) ?? [];
    if (typeof opts.jobId === 'string' && opts.jobId.length > 0) {
      const duplicate = existing.find((item) => item.id === opts.jobId);
      if (duplicate) {
        return {
          ...duplicate,
          deduplicated: true,
        };
      }
    }

    this.sequence += 1;
    const def = QUEUE_DEFINITIONS[queueName];
    const id = typeof opts.jobId === 'string' && opts.jobId ? opts.jobId : `mem-${queueName}-${this.sequence}`;
    const descriptor: EnqueuedJobDescriptor = {
      id,
      queueName,
      name: jobName,
      data,
      opts: {
        attempts: def.defaultAttempts,
        backoff: def.backoffDelayMs > 0 ? { type: 'exponential', delay: def.backoffDelayMs } : undefined,
        ...opts,
      },
      enqueuedAt: new Date(),
    };

    existing.push(descriptor);
    this.jobsByQueue.set(queueName, existing);
    return descriptor;
  }

  public getJobs(queueName: QueueName): EnqueuedJobDescriptor[] {
    return [...(this.jobsByQueue.get(queueName) ?? [])];
  }

  public async getCounts(queueName: QueueName): Promise<QueueCountsSnapshot> {
    const jobs = this.jobsByQueue.get(queueName) ?? [];
    return {
      waiting: jobs.length,
      active: 0,
      completed: 0,
      failed: 0,
      delayed: 0,
    };
  }

  public listQueueNames(): QueueName[] {
    return Array.from(this.jobsByQueue.keys());
  }

  public async close(): Promise<void> {
    this.jobsByQueue.clear();
  }
}

/**
 * Production BullMQ Queue registry backed by Redis with AOF & noeviction guarantees.
 */
export class BullMqQueueDriver implements IQueueDriver {
  private readonly queues = new Map<QueueName, Queue>();
  private readonly connection: BullMqRedisConnectionConfig;

  constructor(connection: BullMqRedisConnectionConfig = getWorkerRedisOptions()) {
    this.connection = connection;
  }

  public getOrCreateQueue(queueName: QueueName): Queue {
    const existing = this.queues.get(queueName);
    if (existing) {
      return existing;
    }

    const def = QUEUE_DEFINITIONS[queueName];
    const queue = new Queue(queueName, {
      connection: this.connection,
      defaultJobOptions: {
        attempts: def.defaultAttempts,
        backoff:
          def.backoffDelayMs > 0
            ? { type: 'exponential', delay: def.backoffDelayMs }
            : undefined,
        removeOnComplete: { count: def.removeOnCompleteCount },
        removeOnFail: { count: def.removeOnFailCount },
      },
    });

    this.queues.set(queueName, queue);
    return queue;
  }

  public async enqueue(
    queueName: QueueName,
    jobName: string,
    data: Record<string, unknown>,
    opts: JobsOptions = {},
  ): Promise<EnqueuedJobDescriptor> {
    const queue = this.getOrCreateQueue(queueName);
    const job = await queue.add(jobName, data, opts);
    return {
      id: job.id ?? '',
      queueName,
      name: job.name,
      data,
      opts,
      enqueuedAt: new Date(job.timestamp),
    };
  }

  public async getCounts(queueName: QueueName): Promise<QueueCountsSnapshot> {
    const queue = this.getOrCreateQueue(queueName);
    const raw = await queue.getJobCounts('waiting', 'active', 'completed', 'failed', 'delayed');
    return {
      waiting: raw['waiting'] ?? 0,
      active: raw['active'] ?? 0,
      completed: raw['completed'] ?? 0,
      failed: raw['failed'] ?? 0,
      delayed: raw['delayed'] ?? 0,
    };
  }

  public listQueueNames(): QueueName[] {
    return Array.from(this.queues.keys());
  }

  public async close(): Promise<void> {
    await Promise.all(Array.from(this.queues.values()).map((q) => q.close()));
    this.queues.clear();
  }
}

export class WorkerQueueManager {
  private readonly driver: IQueueDriver;

  constructor(driver: IQueueDriver = new InMemoryQueueDriver()) {
    this.driver = driver;
  }

  public async enqueue(
    queueName: QueueName,
    jobName: string,
    data: Record<string, unknown>,
    opts?: JobsOptions,
  ): Promise<EnqueuedJobDescriptor> {
    return this.driver.enqueue(queueName, jobName, data, opts);
  }

  public async getCounts(queueName: QueueName): Promise<QueueCountsSnapshot> {
    return this.driver.getCounts(queueName);
  }

  public listQueueNames(): QueueName[] {
    return this.driver.listQueueNames();
  }

  public async close(): Promise<void> {
    await this.driver.close();
  }
}
