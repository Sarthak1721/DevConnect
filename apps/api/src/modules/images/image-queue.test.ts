import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import { OneAtATime, UploadPlaces } from './image-queue';

describe('UploadPlaces', () => {
  it('gives out 5 places and no sixth', () => {
    const places = new UploadPlaces();
    for (let i = 0; i < 5; i += 1) expect(places.take()).not.toBeNull();
    expect(places.take()).toBeNull();
    expect(places.taken).toBe(5);
  });

  it.each([
    ['connection first', ['connectionClosed', 'workEnded']],
    ['work first', ['workEnded', 'connectionClosed']],
  ] as const)('frees a place only after both reports (%s)', (_name, [first, second]) => {
    const places = new UploadPlaces(1);
    const place = places.take();
    place?.[first]();
    place?.[first]();
    expect(places.take()).toBeNull();
    place?.[second]();
    expect(places.taken).toBe(0);
    // Late, repeated reports can't free someone else's place.
    expect(places.take()).not.toBeNull();
    place?.[first]();
    place?.[second]();
    expect(places.taken).toBe(1);
  });
});

describe('OneAtATime', () => {
  it('never runs two tasks at once, keeps the order and survives a failure', async () => {
    const queue = new OneAtATime();
    const log: string[] = [];
    let running = 0;
    const task = (name: string, fail = false) =>
      queue.run(async () => {
        running += 1;
        expect(running).toBe(1);
        await sleep(5);
        running -= 1;
        log.push(name);
        if (fail) throw new Error(name);
        return name;
      });

    const results = await Promise.allSettled([task('a'), task('b', true), task('c')]);
    expect(log).toEqual(['a', 'b', 'c']);
    expect(results.map((result) => result.status)).toEqual(['fulfilled', 'rejected', 'fulfilled']);
  });
});
