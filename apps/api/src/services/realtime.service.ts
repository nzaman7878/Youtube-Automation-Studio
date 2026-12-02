import crypto from 'node:crypto';
import { type Request, type Response } from 'express';
import {
  formatSseComment,
  formatSseFrame,
  QueueName,
  RealtimeEventType,
  type RealtimeEventEnvelope,
} from '@yt-studio/shared';
import { logger } from '../logger/index.js';
import {
  getDefaultRealtimeBus,
  type IRealtimeBus,
} from './realtime-bus.js';

export const DEFAULT_SSE_HEARTBEAT_INTERVAL_MS = 25_000;

export interface EmitRealtimeEventInput<T = Record<string, unknown>> {
  type: RealtimeEventType;
  workspaceId: string;
  jobId?: string;
  queueName?: QueueName;
  channelId?: string;
  data: T;
}

export interface OpenSseStreamOptions {
  workspaceId: string;
  jobId?: string;
  queueName?: QueueName;
  eventTypes?: Set<RealtimeEventType>;
  lastEventId?: string;
  heartbeatIntervalMs?: number;
}

interface ActiveStreamHandle {
  workspaceId: string;
  close: () => void;
}

function matchesStreamFilter(
  event: RealtimeEventEnvelope,
  options: OpenSseStreamOptions,
): boolean {
  if (event.workspaceId !== options.workspaceId) {
    return false;
  }
  if (options.jobId && event.jobId !== options.jobId) {
    return false;
  }
  if (options.queueName && event.queueName !== options.queueName) {
    return false;
  }
  if (options.eventTypes && !options.eventTypes.has(event.type)) {
    return false;
  }
  return true;
}

/**
 * Coordinates typed workspace event publishing and Server-Sent Events (SSE) streaming.
 */
export class RealtimeService {
  private readonly busOverride?: IRealtimeBus;
  private readonly nowProvider: () => Date;
  private readonly idGenerator: () => string;
  private readonly activeStreams = new Set<ActiveStreamHandle>();

  constructor(deps?: {
    bus?: IRealtimeBus;
    nowProvider?: () => Date;
    idGenerator?: () => string;
  }) {
    this.busOverride = deps?.bus;
    this.nowProvider = deps?.nowProvider ?? (() => new Date());
    this.idGenerator =
      deps?.idGenerator ?? (() => `${Date.now()}-${crypto.randomUUID().slice(0, 8)}`);
  }

  private getBus(): IRealtimeBus {
    return this.busOverride ?? getDefaultRealtimeBus();
  }

  public async emitEvent<T = Record<string, unknown>>(
    input: EmitRealtimeEventInput<T>,
  ): Promise<RealtimeEventEnvelope<T>> {
    const envelope: RealtimeEventEnvelope<T> = {
      id: this.idGenerator(),
      type: input.type,
      workspaceId: input.workspaceId,
      ...(input.jobId ? { jobId: input.jobId } : {}),
      ...(input.queueName ? { queueName: input.queueName } : {}),
      ...(input.channelId ? { channelId: input.channelId } : {}),
      timestamp: this.nowProvider().toISOString(),
      data: input.data,
    };

    await this.getBus().publish(envelope as RealtimeEventEnvelope);
    return envelope;
  }

  public async emitSafe<T = Record<string, unknown>>(
    input: EmitRealtimeEventInput<T>,
  ): Promise<void> {
    try {
      await this.emitEvent(input);
    } catch (err) {
      logger.warn(
        { err, type: input.type, workspaceId: input.workspaceId, jobId: input.jobId },
        'Failed to emit realtime event; ignoring cleanly',
      );
    }
  }

  public openSseStream(
    req: Request,
    res: Response,
    options: OpenSseStreamOptions,
  ): () => void {
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');

    const flushable = res as Response & { flushHeaders?: () => void };
    if (typeof flushable.flushHeaders === 'function') {
      flushable.flushHeaders();
    }

    res.write(`retry: 3000\n${formatSseComment('stream-open')}`);

    const writeEvent = (event: RealtimeEventEnvelope): void => {
      if (res.writableEnded || res.destroyed) {
        return;
      }
      if (!matchesStreamFilter(event, options)) {
        return;
      }
      res.write(formatSseFrame(event));
    };

    if (options.lastEventId) {
      const missed = this.getBus().getReplayEventsSince(
        options.workspaceId,
        options.lastEventId,
      );
      for (const item of missed) {
        writeEvent(item);
      }
    }

    const unsubscribe = this.getBus().subscribe(options.workspaceId, writeEvent);

    const heartbeatMs = options.heartbeatIntervalMs ?? DEFAULT_SSE_HEARTBEAT_INTERVAL_MS;
    const heartbeatTimer =
      heartbeatMs > 0
        ? setInterval(() => {
            if (!res.writableEnded && !res.destroyed) {
              res.write(formatSseComment(`heartbeat ${this.nowProvider().toISOString()}`));
            }
          }, heartbeatMs)
        : null;
    if (heartbeatTimer && typeof heartbeatTimer.unref === 'function') {
      heartbeatTimer.unref();
    }

    let closed = false;
    const handle: ActiveStreamHandle = {
      workspaceId: options.workspaceId,
      close: () => {
        if (closed) return;
        closed = true;
        unsubscribe();
        if (heartbeatTimer) {
          clearInterval(heartbeatTimer);
        }
        this.activeStreams.delete(handle);
        if (!res.writableEnded && !res.destroyed) {
          res.end();
        }
      },
    };

    this.activeStreams.add(handle);
    req.on('close', handle.close);
    res.on('close', handle.close);

    return handle.close;
  }

  public getActiveStreamCount(workspaceId?: string): number {
    if (!workspaceId) {
      return this.activeStreams.size;
    }
    let count = 0;
    for (const handle of this.activeStreams) {
      if (handle.workspaceId === workspaceId) {
        count += 1;
      }
    }
    return count;
  }

  public closeAllStreams(): void {
    for (const handle of Array.from(this.activeStreams)) {
      handle.close();
    }
  }
}

export const realtimeService = new RealtimeService();
