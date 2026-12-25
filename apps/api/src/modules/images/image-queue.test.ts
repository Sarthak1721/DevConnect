import { describe, expect, it } from 'vitest';
import { UploadPlaces } from './image-queue';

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
