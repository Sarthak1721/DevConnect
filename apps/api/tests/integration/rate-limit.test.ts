import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app';
import { MemoryBuckets } from '../../src/lib/memory-buckets';
import {
  RATE_LIMITS,
  type RateLimitRule,
  resetRateLimits,
  takeFromBuckets,
} from '../../src/lib/rate-limit';
import { redis } from '../../src/lib/redis';
import { resetDatabase, resetRedis } from '../helpers/db';

// The token buckets with a real Redis, and what happens without one (docs/adr/0031).

const app = createApp();
const login = (password = 'a wrong guess entirely') =>
  request(app)
    .post('/api/v1/auth/login')
    .set('Origin', 'http://localhost:3000')
    .send({ email: 'nobody@example.com', password });

beforeEach(async () => {
  await resetDatabase();
  await resetRedis();
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** Redis' own clock in ms: the script goes by it, not by ours. */
async function redisClock(): Promise<number> {
  const [seconds, microseconds] = await redis.time();
  return Number(seconds) * 1000 + Math.floor(Number(microseconds) / 1000);
}

describe('token buckets in Redis', () => {
  it('give the same answers as the ones in memory', async () => {
    const memory = new MemoryBuckets();
    // Tokens come back so slowly that the moment between the two calls can't change an answer.
    const all = [4, 9, 25].map((capacity) => {
      const key = `capacity-${capacity}`;
      return { key, group: key, capacity, intervalMs: 1_000_000 + capacity };
    });
    let refused = 0;
    for (let i = 0; i < 120; i += 1) {
      // Every combination of the three, in turn.
      const buckets = all.filter((_, n) => ((i % 7) + 1) & (1 << n));
      const inRedis = await redis.takeFromBuckets(buckets);
      const inMemory = memory.take(buckets, await redisClock());
      if (inRedis.some((wait) => wait > 0)) refused += 1;
      expect(inRedis.map((wait) => wait > 0)).toEqual(inMemory.map((wait) => wait > 0));
      inRedis.forEach((wait, n) => {
        expect(Math.abs(wait - (inMemory[n] ?? 0))).toBeLessThan(1_000);
      });
    }
    expect(refused).toBeGreaterThan(20);
    expect(refused).toBeLessThan(110);
  });

  it('allow exactly the limit when many requests arrive at once', async () => {
    const rule: RateLimitRule = { name: 'burst', limit: 7, windowSeconds: 700, store: 'redis' };
    const answers = await Promise.all(
      Array.from({ length: 50 }, () => takeFromBuckets([{ rule, key: 'k' }])),
    );
    expect(answers.filter((refusal) => refusal === undefined)).toHaveLength(7);
  });

  it('expire when they are full again', async () => {
    const rule: RateLimitRule = { name: 'ttl', limit: 10, windowSeconds: 100, store: 'redis' };
    await takeFromBuckets([{ rule, key: 'k' }]);
    await takeFromBuckets([{ rule, key: 'k' }]);
    const ttl = await redis.pTTL('rl:ttl:k');
    expect(ttl).toBeGreaterThan(19_000);
    expect(ttl).toBeLessThanOrEqual(20_000);
  });

  it('work when Redis has forgotten the script (a restart)', async () => {
    await redis.scriptFlush();
    expect(await redis.takeFromBuckets([{ key: 'x', capacity: 1, intervalMs: 1_000 }])).toEqual([
      0,
    ]);
  });
});

describe('a refused sign-in', () => {
  it('takes nothing from the other bucket, and costs no Redis command', async () => {
    for (let i = 0; i < 10; i += 1) expect((await login()).status).toBe(401);
    const script = vi.spyOn(redis, 'takeFromBuckets');
    expect((await login()).status).toBe(429); // Redis says no
    const ipBucket = await redis.keys('rl:login-ip:*');
    const before = await redis.get(ipBucket[0] ?? '');
    expect(script).toHaveBeenCalledTimes(1);

    for (let i = 0; i < 20; i += 1) expect((await login()).status).toBe(429); // we remember

    expect(script).toHaveBeenCalledTimes(1);
    expect(await redis.get(ipBucket[0] ?? '')).toBe(before);
    // Ten requests are in the address' bucket, and none of the refused ones.
    const { limit, windowSeconds } = RATE_LIMITS.loginPerIp;
    const untilFull = Number(before) - (await redisClock());
    expect(untilFull).toBeLessThanOrEqual((10 * windowSeconds * 1000) / limit);
  });
});

describe('without Redis', () => {
  it('10 wrong sign-ins get 401, the next ones 429', async () => {
    vi.spyOn(redis, 'takeFromBuckets').mockRejectedValue(new Error('The client is offline'));

    const statuses: number[] = [];
    for (let i = 0; i < 15; i += 1) statuses.push((await login()).status);

    expect(statuses).toEqual([...Array<number>(10).fill(401), ...Array<number>(5).fill(429)]);
    resetRateLimits();
  });
});
