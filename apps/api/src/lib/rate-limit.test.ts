import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from './errors';
import { logger } from './logger';
import {
  emailKey,
  enforceRateLimits,
  RATE_LIMITS,
  type RateLimitRule,
  resetRateLimits,
  takeFromBuckets,
} from './rate-limit';
import { redis } from './redis';

// Unit test: a fake Redis whose answers each test controls. The integration tests use a real one
// (tests/integration/rate-limit.test.ts).
vi.mock('./redis', () => ({ redis: { takeFromBuckets: vi.fn() } }));
const script = vi.mocked(redis.takeFromBuckets);

const rule: RateLimitRule = { name: 'test', limit: 3, windowSeconds: 60, store: 'redis' };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-25T12:00:00Z'));
  script.mockReset();
  resetRateLimits();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('RATE_LIMITS', () => {
  // Written out a second time on purpose: a zero too many in one of them would be noticed by nobody.
  it('allows exactly this much', () => {
    const limits = Object.entries(RATE_LIMITS).map(([key, { limit, windowSeconds, store }]) => [
      key,
      `${limit} per ${windowSeconds} s, ${store}`,
    ]);
    expect(Object.fromEntries(limits)).toEqual({
      loginPerAccount: '10 per 900 s, redis',
      loginPerIp: '50 per 900 s, redis',
      registerPerIp: '30 per 3600 s, redis',
      githubLinkPerUser: '10 per 900 s, redis',
      githubSyncPerUser: '10 per 3600 s, redis',
      postCreatePerUser: '10 per 900 s, redis',
      postEditPerUser: '30 per 900 s, redis',
      likeChangePerUser: '100 per 900 s, redis',
      followChangePerUser: '50 per 900 s, redis',
      commentCreatePerUser: '30 per 900 s, redis',
      imageUploadPerUser: '20 per 3600 s, redis',
      searchPerIp: '100 per 300 s, redis',
      contentDeletePerUser: '60 per 900 s, redis',
      profileSavePerUser: '60 per 900 s, redis',
      passwordConfirmPerUser: '10 per 900 s, redis',
      perAddress: '300 per 15 s, memory',
      githubCallbackPerIp: '60 per 900 s, memory',
      identityPerUser: '200 per 900 s, memory',
    });
  });

  it.each(Object.values(RATE_LIMITS))(
    '$name gets a token back every whole number of milliseconds',
    ({ limit, windowSeconds }) => {
      expect(Number.isInteger((windowSeconds * 1000) / limit)).toBe(true);
    },
  );

  it('gives every rule its own name', () => {
    const names = Object.values(RATE_LIMITS).map(({ name }) => name);
    expect(new Set(names).size).toBe(names.length);
  });
});

describe('enforceRateLimits', () => {
  it('sends all buckets of a request to Redis in one script', async () => {
    script.mockResolvedValue([0, 0]);

    await enforceRateLimits([
      { rule, key: 'ip:203.0.113.7' },
      { rule: { ...rule, name: 'other', limit: 10 }, key: 'k' },
    ]);

    expect(script).toHaveBeenCalledExactlyOnceWith([
      expect.objectContaining({ key: 'rl:test:ip:203.0.113.7', capacity: 3, intervalMs: 20_000 }),
      expect.objectContaining({ key: 'rl:other:k', capacity: 10, intervalMs: 6_000 }),
    ]);
  });

  it('refuses with 429, the longest wait in whole seconds, and the rules that refused', async () => {
    script.mockResolvedValue([0, 1_200, 4_001]);
    const named = (name: string) => ({ rule: { ...rule, name }, key: 'k' });

    const error = await enforceRateLimits([named('a'), named('b'), named('c')]).catch(
      (e: unknown) => e,
    );

    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({
      statusCode: 429,
      code: 'RATE_LIMITED',
      headers: { 'Retry-After': '5' },
      details: { retryAfterSeconds: 5, rules: ['b', 'c'] },
    });
  });

  it('remembers a refusal until its wait is over, without asking Redis again', async () => {
    script.mockResolvedValue([20_000]);
    await takeFromBuckets([{ rule, key: 'k' }]);
    vi.advanceTimersByTime(19_000);

    expect(await takeFromBuckets([{ rule, key: 'k' }])).toEqual({
      retryAfterSeconds: 1,
      rules: ['test'],
    });
    expect(script).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1_000);
    script.mockResolvedValue([0]);
    expect(await takeFromBuckets([{ rule, key: 'k' }])).toBeUndefined();
    expect(script).toHaveBeenCalledTimes(2);
  });

  it('keeps the limits in memory when Redis fails, and warns once a minute', async () => {
    const warn = vi.spyOn(logger, 'warn');
    script.mockRejectedValue(new Error('The client is offline'));
    const take = () => takeFromBuckets([{ rule, key: 'k' }]);

    expect([await take(), await take(), await take()]).toEqual([undefined, undefined, undefined]);
    expect(await take()).toEqual({ retryAfterSeconds: 20, rules: ['test'] });
    expect(warn).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(60_000);
    await take();
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it('never asks Redis about a rule that lives in memory', async () => {
    const memoryRule: RateLimitRule = { ...rule, store: 'memory' };
    for (let i = 0; i < 3; i += 1) await enforceRateLimits([{ rule: memoryRule, key: 'k' }]);

    await expect(enforceRateLimits([{ rule: memoryRule, key: 'k' }])).rejects.toMatchObject({
      code: 'RATE_LIMITED',
    });
    expect(script).not.toHaveBeenCalled();
  });
});

describe('emailKey', () => {
  it('never puts the email itself into Redis', () => {
    const key = emailKey('someone@example.com');

    expect(key).toMatch(/^email:[0-9a-f]{64}$/);
    expect(key).not.toContain('someone');
  });
});
