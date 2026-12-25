import { describe, expect, it } from 'vitest';
import { FutureMoments, MemoryBuckets } from './memory-buckets';

const START = 1_000_000_000_000;
/** 3 tokens, one back every 20 s. */
const bucket = (key = 'a') => ({ key, group: 'g', capacity: 3, intervalMs: 20_000 });

describe('MemoryBuckets', () => {
  it('allows the capacity at once, then one per interval, with exact waits', () => {
    const buckets = new MemoryBuckets();
    const take = (at: number) => buckets.take([bucket()], START + at)[0];

    expect([take(0), take(0), take(0)]).toEqual([0, 0, 0]);
    expect(take(0)).toBe(20_000);
    expect(take(5_000)).toBe(15_000);
    expect(take(19_999)).toBe(1);
    expect(take(20_000)).toBe(0); // exactly when it said
    expect(take(20_000)).toBe(20_000);
    // Left alone for long enough, it's full again, and no fuller than that.
    expect([1, 2, 3, 4].map(() => take(10_000_000))).toEqual([0, 0, 0, 20_000]);
  });

  it('never allows more than the capacity plus what came back, in any window', () => {
    const buckets = new MemoryBuckets();
    // A caller that tries every 700 ms for 10 minutes, with a break in the middle.
    const allowed: number[] = [];
    for (let at = 0; at < 600_000; at += 700) {
      if (at > 200_000 && at < 290_000) continue;
      if (buckets.take([bucket()], START + at)[0] === 0) allowed.push(at);
    }
    for (const from of allowed) {
      for (const to of allowed.filter((at) => at >= from)) {
        const count = allowed.filter((at) => at >= from && at <= to).length;
        expect(count).toBeLessThanOrEqual(3 + Math.floor((to - from) / 20_000));
      }
    }
    expect(allowed.length).toBeGreaterThan(20);
  });

  it('takes from no bucket when one of them refuses', () => {
    const buckets = new MemoryBuckets();
    const wide = { ...bucket('wide'), capacity: 5 };
    for (let i = 0; i < 3; i += 1) buckets.take([bucket('narrow')], START);

    for (let i = 0; i < 10; i += 1) {
      expect(buckets.take([wide, bucket('narrow')], START)).toEqual([0, 20_000]);
    }
    // All five of the wide bucket are still there.
    for (let i = 0; i < 5; i += 1) expect(buckets.take([wide], START)).toEqual([0]);
    expect(buckets.take([wide], START)).toEqual([20_000]);
  });

  it('drops full buckets every 10 s', () => {
    const buckets = new MemoryBuckets();
    buckets.take([bucket('a')], START); // full again after 20 s
    buckets.take([bucket('b')], START + 9_000); // … after 29 s
    expect(buckets.size).toBe(2);
    buckets.take([bucket('b')], START + 25_000);
    expect(buckets.size).toBe(1);
  });

  it('lets new keys share one bucket once it holds the maximum, and keeps the known ones', () => {
    const buckets = new MemoryBuckets(2);
    buckets.take([bucket('a')], START);
    buckets.take([bucket('b')], START);

    const strangers = ['c', 'd', 'e', 'f'].map((key) => buckets.take([bucket(key)], START)[0]);

    expect(strangers).toEqual([0, 0, 0, 20_000]);
    expect(buckets.size).toBe(3); // a, b and the shared one
    expect(buckets.take([bucket('a')], START)).toEqual([0]);
  });
});

describe('FutureMoments', () => {
  it('has room for a known key, but not for a new one above the maximum', () => {
    const moments = new FutureMoments(1);
    moments.set('a', START + 5);
    expect(moments.hasRoomFor('a')).toBe(true);
    expect(moments.hasRoomFor('b')).toBe(false);
    moments.clear();
    expect(moments.hasRoomFor('b')).toBe(true);
  });
});
