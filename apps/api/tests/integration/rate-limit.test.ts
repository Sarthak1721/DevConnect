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
import { accessTokenFor, createPost, createUser } from '../helpers/factories';
import { callback, expectOutcome, linkCookieLine } from '../helpers/github';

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

describe('the rules of Phase 12', () => {
  /** Sends the same request until it's refused; returns how many got through. */
  async function allowed(send: () => Promise<{ status: number }>, limit: number) {
    for (let i = 0; i < limit; i += 1) expect((await send()).status).not.toBe(429);
    expect((await send()).status).toBe(429);
  }

  it('60 profile writes per 15 minutes, all kinds together', async () => {
    const authorization = `Bearer ${await accessTokenFor((await createUser()).id)}`;
    const api = request(app);
    const me = (method: 'patch' | 'put' | 'delete', path: string, body?: object) =>
      api[method](`/api/v1/users/me/${path}`).set('Authorization', authorization).send(body);
    const writes = [
      () => me('patch', 'profile', { headline: 'Engineer' }),
      () => me('put', 'skills', { skills: [] }),
      () => me('put', 'github/featured', { repoIds: [] }),
      () => me('delete', 'github'),
      () => me('delete', 'avatar'),
    ];
    let i = 0;
    await allowed(async () => {
      i += 1;
      return writes[i % writes.length]?.() ?? { status: 0 };
    }, 60);
    // None of them gets through now, whichever used up the bucket.
    for (const write of writes) expect((await write()).status).toBe(429);
  });

  it('60 deleted posts and comments per 15 minutes, together', async () => {
    const user = await createUser();
    const authorization = `Bearer ${await accessTokenFor(user.id)}`;
    const post = await createPost(user.id);
    let i = 0;
    await allowed(async () => {
      i += 1;
      // Unknown ids: refused with 404, but counted.
      const path = i % 2 ? 'posts' : 'comments';
      return request(app)
        .delete(`/api/v1/${path}/019a8e2f-5c3b-7d2e-9f10-2b3c4d5e6f70`)
        .set('Authorization', authorization);
    }, 60);
    const refused = await request(app)
      .delete(`/api/v1/posts/${post.id}`)
      .set('Authorization', authorization);
    expect(refused.status).toBe(429);
  });

  it('200 identity lookups per 15 minutes, counted without Redis', async () => {
    const authorization = `Bearer ${await accessTokenFor((await createUser()).id)}`;
    await allowed(
      async () => request(app).get('/api/v1/auth/me').set('Authorization', authorization),
      200,
    );
    expect(await redis.keys('rl:*')).toEqual([]);
  });

  it('60 GitHub callbacks per address, then back to the editor like any other failure', async () => {
    const arrive = () => callback(app, new URLSearchParams({ state: 'unknown', code: 'x' }));
    for (let i = 0; i < 60; i += 1) expectOutcome(await arrive(), 'expired');

    const refused = await arrive();
    expectOutcome(refused, 'error');
    expect(linkCookieLine(refused.headers['set-cookie'])).toContain('Expires=Thu, 01 Jan 1970');
  });
});
