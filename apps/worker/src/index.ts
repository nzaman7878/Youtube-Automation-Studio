import { QueueName, VideoPipelineStatus } from '@yt-studio/shared';
import { config } from './config.js';
import { WorkerApplication, type WorkerHealthSnapshot } from './worker-app.js';

export * from './config.js';
export * from './connection.js';
export * from './handlers/job-handler.registry.js';
export * from './queues/queue-manager.js';
export * from './scheduler/cron-scheduler.js';
export * from './tracking/job-tracker.js';
export * from './observability/queue-metrics.js';
export * from './worker-app.js';

export interface WorkerJobPayload {
  jobId: string;
  stage: VideoPipelineStatus;
  payload: Record<string, unknown>;
}

let activeApp: WorkerApplication | null = null;

export function initializeWorker(): {
  status: string;
  environment: string;
  redisHost: string;
  supportedStages: VideoPipelineStatus[];
  registeredQueues: QueueName[];
  health: WorkerHealthSnapshot;
} {
  console.log(`Initializing YT Automation Studio BullMQ Worker subsystem [${config.NODE_ENV}]...`);
  console.log(`Connecting BullMQ queues to Redis at ${config.REDIS_HOST}:${config.REDIS_PORT}`);

  if (!activeApp) {
    activeApp = new WorkerApplication();
  }
  const health = activeApp.start();

  return {
    status: health.status === 'running' ? 'initialized' : 'stopped',
    environment: config.NODE_ENV,
    redisHost: health.redis.host,
    supportedStages: Object.values(VideoPipelineStatus),
    registeredQueues: activeApp.getRegistry().listRegisteredQueues(),
    health,
  };
}

export async function shutdownWorker(signal = 'SIGTERM'): Promise<void> {
  if (activeApp) {
    await activeApp.shutdown(signal);
    activeApp = null;
  }
}

if (config.NODE_ENV !== 'test') {
  initializeWorker();

  const handleSignal = (signal: NodeJS.Signals): void => {
    void shutdownWorker(signal).finally(() => {
      process.exit(0);
    });
  };

  process.once('SIGINT', handleSignal);
  process.once('SIGTERM', handleSignal);
}
