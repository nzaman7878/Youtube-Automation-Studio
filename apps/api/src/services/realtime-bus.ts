import { Redis } from 'ioredis';
import { type RealtimeEventEnvelope } from '@yt-studio/shared';
import { config } from '../config.js';
import { logger } from '../logger/index.js';

export type RealtimeListener = (event: RealtimeEventEnvelope) => void;

export interface IRealtimeBus {
  publish(event: RealtimeEventEnvelope): Promise<void>;
  subscribe(workspaceId: string, listener: RealtimeListener): () => void;
  getReplayEventsSince(workspaceId: string, lastEventId: string): RealtimeEventEnvelope[];
}

export interface RedisPubSubPublisherLike {
  publish(channel: string, message: string): Promise<number>;
}

export interface RedisPubSubSubscriberLike {
  subscribe(channel: string, ...args: unknown[]): Promise<unknown>;
  on(event: 'message', listener: (channel: string, message: string) => void): unknown;
}

const DEFAULT_MAX_HISTORY_PER_WORKSPACE = 200;
export const REALTIME_REDIS_CHANNEL = 'yt:realtime:events';

/**
 * Local in-memory workspace event bus with bounded ring buffer for `Last-Event-ID` replay.
 */
export class InMemoryRealtimeBus implements IRealtimeBus {
  private readonly listenersByWorkspace = new Map<string, Set<RealtimeListener>>();
  private readonly historyByWorkspace = new Map<string, RealtimeEventEnvelope[]>();
  private readonly maxHistoryPerWorkspace: number;

  constructor(maxHistoryPerWorkspace = DEFAULT_MAX_HISTORY_PER_WORKSPACE) {
    this.maxHistoryPerWorkspace = Math.max(10, maxHistoryPerWorkspace);
  }

  public recordAndDispatchLocal(event: RealtimeEventEnvelope): void {
    const history = this.historyByWorkspace.get(event.workspaceId) ?? [];
    history.push(event);
    if (history.length > this.maxHistoryPerWorkspace) {
      history.splice(0, history.length - this.maxHistoryPerWorkspace);
    }
    this.historyByWorkspace.set(event.workspaceId, history);

    const listeners = this.listenersByWorkspace.get(event.workspaceId);
    if (!listeners || listeners.size === 0) {
      return;
    }

    for (const listener of Array.from(listeners)) {
      try {
        listener(event);
      } catch (err) {
        logger.warn({ err, eventId: event.id }, 'Realtime subscriber callback threw an error');
      }
    }
  }

  public async publish(event: RealtimeEventEnvelope): Promise<void> {
    this.recordAndDispatchLocal(event);
  }

  public subscribe(workspaceId: string, listener: RealtimeListener): () => void {
    let set = this.listenersByWorkspace.get(workspaceId);
    if (!set) {
      set = new Set();
      this.listenersByWorkspace.set(workspaceId, set);
    }
    set.add(listener);

    return () => {
      const current = this.listenersByWorkspace.get(workspaceId);
      if (!current) return;
      current.delete(listener);
      if (current.size === 0) {
        this.listenersByWorkspace.delete(workspaceId);
      }
    };
  }

  public getReplayEventsSince(
    workspaceId: string,
    lastEventId: string,
  ): RealtimeEventEnvelope[] {
    const history = this.historyByWorkspace.get(workspaceId);
    if (!history || history.length === 0) {
      return [];
    }

    const idx = history.findIndex((item) => item.id === lastEventId);
    if (idx === -1) {
      return [];
    }
    return history.slice(idx + 1);
  }

  public getSubscriberCount(workspaceId?: string): number {
    if (workspaceId) {
      return this.listenersByWorkspace.get(workspaceId)?.size ?? 0;
    }
    let total = 0;
    for (const set of this.listenersByWorkspace.values()) {
      total += set.size;
    }
    return total;
  }

  public reset(): void {
    this.listenersByWorkspace.clear();
    this.historyByWorkspace.clear();
  }
}

/**
 * Redis Pub/Sub backed realtime event bus for horizontal cross-replica SSE fan-out.
 */
export class RedisPubSubRealtimeBus implements IRealtimeBus {
  private readonly publisher: RedisPubSubPublisherLike;
  private readonly subscriber: RedisPubSubSubscriberLike;
  private readonly localBus: InMemoryRealtimeBus;
  private readonly channel: string;
  private subscriptionPromise: Promise<unknown> | null = null;

  constructor(
    publisher: RedisPubSubPublisherLike,
    subscriber: RedisPubSubSubscriberLike,
    options?: {
      localBus?: InMemoryRealtimeBus;
      channel?: string;
    },
  ) {
    this.publisher = publisher;
    this.subscriber = subscriber;
    this.localBus = options?.localBus ?? new InMemoryRealtimeBus();
    this.channel = options?.channel ?? REALTIME_REDIS_CHANNEL;

    this.subscriber.on('message', (channel: string, rawMessage: string) => {
      if (channel !== this.channel) {
        return;
      }
      try {
        const event = JSON.parse(rawMessage) as RealtimeEventEnvelope;
        if (event && typeof event.workspaceId === 'string' && typeof event.id === 'string') {
          this.localBus.recordAndDispatchLocal(event);
        }
      } catch (err) {
        logger.warn({ err }, 'Failed to parse Redis pub/sub realtime payload');
      }
    });
  }

  public ensureSubscribed(): Promise<unknown> {
    if (!this.subscriptionPromise) {
      this.subscriptionPromise = this.subscriber.subscribe(this.channel);
    }
    return this.subscriptionPromise;
  }

  public async publish(event: RealtimeEventEnvelope): Promise<void> {
    await this.ensureSubscribed();
    await this.publisher.publish(this.channel, JSON.stringify(event));
  }

  public subscribe(workspaceId: string, listener: RealtimeListener): () => void {
    void this.ensureSubscribed();
    return this.localBus.subscribe(workspaceId, listener);
  }

  public getReplayEventsSince(
    workspaceId: string,
    lastEventId: string,
  ): RealtimeEventEnvelope[] {
    return this.localBus.getReplayEventsSince(workspaceId, lastEventId);
  }
}

export const inMemoryRealtimeBus = new InMemoryRealtimeBus();
let defaultRealtimeBus: IRealtimeBus = inMemoryRealtimeBus;

export function getDefaultRealtimeBus(): IRealtimeBus {
  return defaultRealtimeBus;
}

export function setDefaultRealtimeBus(bus: IRealtimeBus): void {
  defaultRealtimeBus = bus;
}

export async function initializeRedisRealtimeBus(
  redisUrl: string = config.REDIS_URL,
): Promise<IRealtimeBus> {
  if (config.NODE_ENV === 'test') {
    return defaultRealtimeBus;
  }

  const pubClient = new Redis(redisUrl, {
    lazyConnect: true,
    maxRetriesPerRequest: 2,
    enableReadyCheck: true,
  });
  const subClient = new Redis(redisUrl, {
    lazyConnect: true,
    maxRetriesPerRequest: 2,
    enableReadyCheck: true,
  });

  pubClient.on('error', (err: Error) => {
    logger.warn({ err }, 'Redis realtime publisher connection error');
  });
  subClient.on('error', (err: Error) => {
    logger.warn({ err }, 'Redis realtime subscriber connection error');
  });

  try {
    await Promise.all([pubClient.connect(), subClient.connect()]);
    const bus = new RedisPubSubRealtimeBus(pubClient, subClient, {
      localBus: inMemoryRealtimeBus,
    });
    await bus.ensureSubscribed();
    setDefaultRealtimeBus(bus);
    logger.info('Redis Pub/Sub realtime event bus initialized');
    return bus;
  } catch (err) {
    logger.warn(
      { err },
      'Redis unavailable for realtime Pub/Sub; continuing with in-memory realtime bus',
    );
    pubClient.disconnect();
    subClient.disconnect();
    return defaultRealtimeBus;
  }
}
