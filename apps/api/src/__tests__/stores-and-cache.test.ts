import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { RealtimeEventType, UserRole } from '@yt-studio/shared';
import {
  InMemoryIdempotencyStore,
  RedisIdempotencyStore,
  getDefaultIdempotencyStore,
  setDefaultIdempotencyStore,
} from '../services/idempotency-store.js';
import { LoggerMailerService } from '../services/mailer.service.js';
import {
  RedisQuotaStore,
  getDefaultQuotaStore,
  setDefaultQuotaStore,
} from '../services/quota-store.js';
import {
  InMemoryRealtimeBus,
  REALTIME_REDIS_CHANNEL,
  RedisPubSubRealtimeBus,
  getDefaultRealtimeBus,
  setDefaultRealtimeBus,
} from '../services/realtime-bus.js';
import {
  InMemoryVideoCacheStore,
  RedisVideoCacheStore,
  getDefaultVideoCacheStore,
  setDefaultVideoCacheStore,
} from '../services/video-cache.service.js';

describe('@yt-studio/api stores, cache, realtime bus, and mailer unit tests', () => {
  it('supports TTL expiry and Redis delegation in InMemoryVideoCacheStore & RedisVideoCacheStore', async () => {
    let now = 10_000;
    const memCache = new InMemoryVideoCacheStore(() => now);
    await memCache.set('vid:1', '{"ok":true}', 10);
    await expect(memCache.get('vid:1')).resolves.toBe('{"ok":true}');
    now += 11_000;
    await expect(memCache.get('vid:1')).resolves.toBeNull();
    await memCache.set('vid:2', 'x', 5);
    await memCache.del('vid:2');
    await expect(memCache.get('vid:2')).resolves.toBeNull();
    memCache.reset();

    const redisMock = {
      get: vi.fn().mockResolvedValue('cached'),
      setex: vi.fn().mockResolvedValue('OK'),
      del: vi.fn().mockResolvedValue(1),
    };
    const redisCache = new RedisVideoCacheStore(redisMock);
    await expect(redisCache.get('k')).resolves.toBe('cached');
    await redisCache.set('k', 'v', 30);
    await redisCache.del();
    await redisCache.del('k');
    expect(redisMock.setex).toHaveBeenCalledWith('k', 30, 'v');
    expect(redisMock.del).toHaveBeenCalledWith('k');

    const prev = getDefaultVideoCacheStore();
    setDefaultVideoCacheStore(redisCache);
    expect(getDefaultVideoCacheStore()).toBe(redisCache);
    setDefaultVideoCacheStore(prev);
  });

  it('delegates RedisQuotaStore consume, getUsage, and markCircuitBreakerLogged', async () => {
    const redisMock = {
      eval: vi.fn().mockResolvedValue([1, 150, 50]),
      get: vi.fn().mockResolvedValueOnce('150').mockResolvedValueOnce('50'),
      set: vi.fn().mockResolvedValue('OK'),
    };
    const quotaStore = new RedisQuotaStore(redisMock);
    await expect(
      quotaStore.tryConsume({
        workspaceId: 'ws-1',
        channelId: 'ch-1',
        datePst: '2026-12-16',
        cost: 50,
        maxAllowedUnits: 10000,
      }),
    ).resolves.toEqual({ allowed: true, usedUnits: 150, channelUsedUnits: 50 });

    await expect(quotaStore.getUsage('ws-1', '2026-12-16', 'ch-1')).resolves.toEqual({
      usedUnits: 150,
      channelUsedUnits: 50,
    });
    await expect(quotaStore.markCircuitBreakerLogged('ws-1', '2026-12-16')).resolves.toBe(true);

    const prev = getDefaultQuotaStore();
    setDefaultQuotaStore(quotaStore);
    expect(getDefaultQuotaStore()).toBe(quotaStore);
    setDefaultQuotaStore(prev);
  });

  it('enforces lock exclusivity, TTL expiry, and Redis parity in IdempotencyStores', async () => {
    let now = 5_000;
    const mem = new InMemoryIdempotencyStore(() => now);
    await expect(mem.acquireLock('k1', 'tok1', 10)).resolves.toBe(true);
    await expect(mem.acquireLock('k1', 'tok2', 10)).resolves.toBe(false);
    await expect(mem.releaseLock('k1', 'wrong')).resolves.toBe(false);
    await expect(mem.releaseLock('k1', 'tok1')).resolves.toBe(true);
    await mem.setRecord('rec1', 'val1', 5);
    await expect(mem.getRecord('rec1')).resolves.toBe('val1');
    now += 6_000;
    await expect(mem.getRecord('rec1')).resolves.toBeNull();
    await mem.deleteRecord('rec1');

    const redisMock = {
      set: vi.fn().mockResolvedValue('OK'),
      eval: vi.fn().mockResolvedValue(1),
      get: vi.fn().mockResolvedValue('saved'),
      setex: vi.fn().mockResolvedValue('OK'),
      del: vi.fn().mockResolvedValue(1),
    };
    const redisStore = new RedisIdempotencyStore(redisMock);
    await expect(redisStore.acquireLock('k', 't', 10)).resolves.toBe(true);
    await expect(redisStore.releaseLock('k', 't')).resolves.toBe(true);
    await expect(redisStore.getRecord('k')).resolves.toBe('saved');
    await redisStore.setRecord('k', 'v', 10);
    await redisStore.deleteRecord('k');

    const prev = getDefaultIdempotencyStore();
    setDefaultIdempotencyStore(redisStore);
    expect(getDefaultIdempotencyStore()).toBe(redisStore);
    setDefaultIdempotencyStore(prev);
  });

  it('routes RedisPubSubRealtimeBus messages, handles malformed payloads, and supports Mailer logging', async () => {
    const localBus = new InMemoryRealtimeBus(10);
    const subEmitter = new EventEmitter();
    const subscriber = Object.assign(subEmitter, {
      subscribe: vi.fn().mockResolvedValue(1),
    });
    const publisher = {
      publish: vi.fn().mockResolvedValue(1),
    };

    const bus = new RedisPubSubRealtimeBus(publisher, subscriber, { localBus });
    const received: string[] = [];
    const unsubscribe = bus.subscribe('ws-1', (evt) => {
      received.push(evt.id);
    });

    const baseEvent = {
      id: 'evt-0',
      workspaceId: 'ws-1',
      type: RealtimeEventType.JOB_PROGRESS,
      timestamp: '2026-12-16T00:00:00.000Z',
      data: { ok: true },
    };
    subEmitter.emit('message', REALTIME_REDIS_CHANNEL, JSON.stringify(baseEvent));

    const event = {
      id: 'evt-1',
      workspaceId: 'ws-1',
      type: RealtimeEventType.JOB_COMPLETED,
      timestamp: '2026-12-16T00:00:01.000Z',
      data: { ok: true },
    };
    await bus.publish(event);
    expect(publisher.publish).toHaveBeenCalledWith(REALTIME_REDIS_CHANNEL, JSON.stringify(event));

    // Simulate incoming Redis pub/sub messages (wrong channel, invalid json, valid event)
    subEmitter.emit('message', 'other-channel', '{}');
    subEmitter.emit('message', REALTIME_REDIS_CHANNEL, '{broken-json');
    subEmitter.emit('message', REALTIME_REDIS_CHANNEL, JSON.stringify(event));
    expect(received).toEqual(['evt-0', 'evt-1']);
    expect(bus.getReplayEventsSince('ws-1', 'evt-0')).toHaveLength(1);
    expect(bus.getReplayEventsSince('ws-1', 'non-existent-evt')).toEqual([]);
    expect(bus.getReplayEventsSince('unknown-ws', 'evt-0')).toEqual([]);
    unsubscribe();
    unsubscribe(); // Safe idempotent double-unsubscribe

    const ringBus = new InMemoryRealtimeBus(2);
    const throwingUnsub = ringBus.subscribe('ws-ring', () => {
      throw new Error('listener failed');
    });
    for (let i = 0; i < 12; i += 1) {
      await ringBus.publish({
        id: `ring-${i}`,
        workspaceId: 'ws-ring',
        type: RealtimeEventType.JOB_PROGRESS,
        timestamp: '2026-12-16T00:00:00.000Z',
        data: { i },
      });
    }
    expect(ringBus.getReplayEventsSince('ws-ring', 'ring-9')).toHaveLength(2);
    throwingUnsub();

    const prevBus = getDefaultRealtimeBus();
    setDefaultRealtimeBus(bus);
    expect(getDefaultRealtimeBus()).toBe(bus);
    setDefaultRealtimeBus(prevBus);

    const mailer = new LoggerMailerService();
    await mailer.sendVerificationEmail('a@b.com', 'A', 'tok');
    await mailer.sendPasswordResetEmail('a@b.com', 'A', 'tok');
    await mailer.sendWorkspaceInvitationEmail('a@b.com', 'WS', 'Owner', UserRole.EDITOR, 'tok');
    await mailer.sendNotificationEmail('a@b.com', 'Subj', 'Body', 'QUOTA');
  });
});
