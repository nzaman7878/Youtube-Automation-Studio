import {
  BaseWorkerPayloadSchema,
  QueueName,
  type BaseWorkerPayload,
} from '@yt-studio/shared';

export interface WorkerJobContext {
  jobId: string;
  queueName: QueueName;
  jobName: string;
  attemptsMade: number;
  timestamp: number;
  reportProgress?: (progressPercent: number, message?: string) => Promise<void>;
}

export interface JobExecutionResult {
  handled: boolean;
  queueName: QueueName;
  jobId: string;
  summary: string;
  output?: Record<string, unknown>;
}

export type QueueJobHandler<T = Record<string, unknown>> = (
  payload: T,
  context: WorkerJobContext,
) => Promise<JobExecutionResult>;

export type { BaseWorkerPayload };

/**
 * Registry mapping each domain QueueName to a validated asynchronous processor function.
 */
export class JobHandlerRegistry {
  private readonly handlers = new Map<QueueName, QueueJobHandler>();

  public register<T = Record<string, unknown>>(
    queueName: QueueName,
    handler: QueueJobHandler<T>,
  ): void {
    this.handlers.set(queueName, handler as QueueJobHandler);
  }

  public get(queueName: QueueName): QueueJobHandler | undefined {
    return this.handlers.get(queueName);
  }

  public has(queueName: QueueName): boolean {
    return this.handlers.has(queueName);
  }

  public listRegisteredQueues(): QueueName[] {
    return Array.from(this.handlers.keys());
  }

  public async dispatch(
    queueName: QueueName,
    rawPayload: unknown,
    context: WorkerJobContext,
  ): Promise<JobExecutionResult> {
    const handler = this.handlers.get(queueName);
    if (!handler) {
      throw new Error(`No worker handler registered for queue '${queueName}'`);
    }

    const validatedPayload = BaseWorkerPayloadSchema.parse(rawPayload);
    return handler(validatedPayload, context);
  }
}

export function createDefaultJobHandlerRegistry(): JobHandlerRegistry {
  const registry = new JobHandlerRegistry();

  const defaultQueues: QueueName[] = [
    QueueName.VIDEO_UPLOAD,
    QueueName.VIDEO_PUBLISH,
    QueueName.CHANNEL_SYNC,
    QueueName.AI_GENERATION,
    QueueName.COMMENT_MODERATION,
    QueueName.ANALYTICS_INGEST,
  ];

  for (const queueName of defaultQueues) {
    registry.register<BaseWorkerPayload>(queueName, async (payload, context) => ({
      handled: true,
      queueName,
      jobId: context.jobId,
      summary: `Processed ${context.jobName} on ${queueName}`,
      output: {
        workspaceId: payload.workspaceId,
        ...(payload.channelId ? { channelId: payload.channelId } : {}),
        attemptsMade: context.attemptsMade,
      },
    }));
  }

  return registry;
}
