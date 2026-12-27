import { describe, expect, it } from 'vitest';
import { hueOf, HUES } from './hues';

describe('hueOf', () => {
  it('gives the same username the same colour', () => {
    expect(hueOf('meera-k')).toBe(hueOf('meera-k'));
  });

  it('uses all colours about equally often', () => {
    const count = new Map(HUES.map((hue) => [hue, 0]));
    for (let i = 0; i < 7000; i += 1) {
      const hue = hueOf(`user-${i}`);
      count.set(hue, (count.get(hue) ?? 0) + 1);
    }
    for (const times of count.values()) expect(times).toBeGreaterThan(700);
  });
});
