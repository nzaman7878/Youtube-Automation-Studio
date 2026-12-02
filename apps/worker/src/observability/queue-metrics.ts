import { QUEUE_DEFINITIONS, QueueName } from '@yt-studio/shared';

export interface QueueRuntimeMetrics {
  queueName: QueueName;
  concurrency: number;
  processedCount: number;
  succeededCount: number;
  failedCount: number;
  deadLetteredCount: number;
  failureRatePercent: number;
  avgDurationMs: number;
  minDurationMs: number;
  maxDurationMs: number;
  p95DurationMs: number;
  lastProcessedAt?: string;
  lastErrorAt?: string;
  lastErrorCode?: string;
  lastErrorMessage?: string;
}

export interface WorkerObservabilitySnapshot {
  status: 'running' | 'stopped';
  uptimeMs: number;
  collectedAt: string;
  totalProcessed: number;
  totalSucceeded: number;
  totalFailed: number;
  totalDeadLettered: number;
  queues: QueueRuntimeMetrics[];
}

interface InternalQueueCounter {
  processedCount: number;
  succeededCount: number;
  failedCount: number;
  deadLetteredCount: number;
  totalDurationMs: number;
  minDurationMs: number | null;
  maxDurationMs: number;
  durations: number[];
  lastProcessedAt?: string;
  lastErrorAt?: string;
  lastErrorCode?: string;
  lastErrorMessage?: string;
}

const MAX_LATENCY_SAMPLES = 200;

function computePercentile(sorted: number[], percentile: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((percentile / 100) * sorted.length) - 1),
  );
  return sorted[idx] ?? 0;
}

/**
 * In-process per-queue execution counter & sliding latency window collector for worker processes.
 */
export class WorkerQueueMetricsCollector {
  private readonly counters = new Map<QueueName, InternalQueueCounter>();
  private readonly nowProvider: () => Date;

  constructor(nowProvider: () => Date = () => new Date()) {
    this.nowProvider = nowProvider;
  }

  private ensureCounter(queueName: QueueName): InternalQueueCounter {
    let counter = this.counters.get(queueName);
    if (!counter) {
      counter = {
        processedCount: 0,
        succeededCount: 0,
        failedCount: 0,
        deadLetteredCount: 0,
        totalDurationMs: 0,
        minDurationMs: null,
        maxDurationMs: 0,
        durations: [],
      };
      this.counters.set(queueName, counter);
    }
    return counter;
  }

  private pushLatency(counter: InternalQueueCounter, durationMs: number): void {
    const safeMs = Math.max(0, Math.round(durationMs));
    counter.totalDurationMs += safeMs;
    counter.minDurationMs =
      counter.minDurationMs === null ? safeMs : Math.min(counter.minDurationMs, safeMs);
    counter.maxDurationMs = Math.max(counter.maxDurationMs, safeMs);
    counter.durations.push(safeMs);
    if (counter.durations.length > MAX_LATENCY_SAMPLES) {
      counter.durations.shift();
    }
  }

  public recordSuccess(queueName: QueueName, durationMs: number): void {
    const counter = this.ensureCounter(queueName);
    counter.processedCount += 1;
    counter.succeededCount += 1;
    this.pushLatency(counter, durationMs);
    counter.lastProcessedAt = this.nowProvider().toISOString();
  }

  public recordFailure(
    queueName: QueueName,
    durationMs: number,
    errorCode: string,
    errorMessage: string,
  ): void {
    const counter = this.ensureCounter(queueName);
    counter.processedCount += 1;
    counter.failedCount += 1;
    this.pushLatency(counter, durationMs);
    const nowIso = this.nowProvider().toISOString();
    counter.lastProcessedAt = nowIso;
    counter.lastErrorAt = nowIso;
    counter.lastErrorCode = errorCode;
    counter.lastErrorMessage = errorMessage;
  }

  public recordDeadLetter(queueName: QueueName): void {
    const counter = this.ensureCounter(queueName);
    counter.deadLetteredCount += 1;
  }

  public getQueueMetrics(queueName: QueueName): QueueRuntimeMetrics {
    const counter = this.ensureCounter(queueName);
    const sorted = [...counter.durations].sort((a, b) => a - b);
    const avgDurationMs =
      counter.processedCount > 0
        ? Math.round(counter.totalDurationMs / counter.processedCount)
        : 0;
    const failureRatePercent =
      counter.processedCount > 0
        ? Math.round((counter.failedCount / counter.processedCount) * 10000) / 100
        : 0;

    return {
      queueName,
      concurrency: QUEUE_DEFINITIONS[queueName].concurrency,
      processedCount: counter.processedCount,
      succeededCount: counter.succeededCount,
      failedCount: counter.failedCount,
      deadLetteredCount: counter.deadLetteredCount,
      failureRatePercent,
      avgDurationMs,
      minDurationMs: counter.minDurationMs ?? 0,
      maxDurationMs: counter.maxDurationMs,
      p95DurationMs: computePercentile(sorted, 95),
      ...(counter.lastProcessedAt ? { lastProcessedAt: counter.lastProcessedAt } : {}),
      ...(counter.lastErrorAt ? { lastErrorAt: counter.lastErrorAt } : {}),
      ...(counter.lastErrorCode ? { lastErrorCode: counter.lastErrorCode } : {}),
      ...(counter.lastErrorMessage ? { lastErrorMessage: counter.lastErrorMessage } : {}),
    };
  }

  public getSnapshot(status: 'running' | 'stopped', uptimeMs: number): WorkerObservabilitySnapshot {
    const queues = Object.values(QueueName).map((queueName) =>
      this.getQueueMetrics(queueName),
    );
    const totalProcessed = queues.reduce((sum, q) => sum + q.processedCount, 0);
    const totalSucceeded = queues.reduce((sum, q) => sum + q.succeededCount, 0);
    const totalFailed = queues.reduce((sum, q) => sum + q.failedCount, 0);
    const totalDeadLettered = queues.reduce((sum, q) => sum + q.deadLetteredCount, 0);

    return {
      status,
      uptimeMs,
      collectedAt: this.nowProvider().toISOString(),
      totalProcessed,
      totalSucceeded,
      totalFailed,
      totalDeadLettered,
      queues,
    };
  }

  public reset(): void {
    this.counters.clear();
  }
}
