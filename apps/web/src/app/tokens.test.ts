import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { HUES } from '@/lib/hues';
import { CANVAS, HUE_COLORS, INK, MUTED, SURFACE } from '@/lib/server/share/colors';

const css = readFileSync(new URL('./tokens.css', import.meta.url), 'utf8');

/** The colours a block sets: { '--color-ink': '#0b0b0c', … }. */
function colorsIn(block: string): Record<string, string> {
  return Object.fromEntries(
    [...block.matchAll(/(--[\w-]+): (#[\da-f]{6});/g)].map(([, name = '', color = '']) => [
      name,
      color,
    ]),
  );
}
const dark = [
  ...css.matchAll(/:root(?::not\(\[data-theme='light'\]\)|\[data-theme='dark'\]) \{([^}]*)\}/g),
].map(([, block = '']) => block);
const light = colorsIn(css.slice(0, css.indexOf('@media')));
const themes = { light, dark: { ...light, ...colorsIn(dark[0] ?? '') } };

/** The contrast of two colours as WCAG 2 defines it, from 1 to 21. */
function contrast(a: string, b: string): number {
  const luminance = (hex: string) => {
    const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((at) => {
      const channel = parseInt(hex.slice(at, at + 2), 16) / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  };
  const [high = 0, low = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}

describe('the design tokens', () => {
  it('have the same dark theme in both blocks', () => {
    expect(dark).toHaveLength(2);
    expect(dark[0]?.replaceAll(/\s+/g, ' ')).toBe(dark[1]?.replaceAll(/\s+/g, ' '));
  });

  it('are the colours of the share pictures too', () => {
    expect([CANVAS, INK, MUTED, SURFACE]).toEqual(
      ['canvas', 'ink', 'muted', 'surface'].map((name) => light[`--color-${name}`]),
    );
    for (const hue of HUES) {
      expect(HUE_COLORS[hue]).toEqual({ hue: light[`--${hue}`], on: light[`--on-${hue}`] });
    }
  });

  it.each(Object.entries(themes))('can be read in the %s theme', (_theme, colors) => {
    const text = ['ink', 'muted', 'success', 'danger'].map((name) => `--color-${name}`);
    const code = ['keyword', 'string', 'number', 'name', 'comment'].map(
      (name) => `--color-code-${name}`,
    );
    const pairs = [
      ...text.flatMap((name) => [
        [name, '--color-canvas', 4.5],
        [name, '--color-surface', 4.5],
      ]),
      ...code.map((name) => [name, '--color-surface', 4.5]),
      ...HUES.map((hue) => [`--on-${hue}`, `--${hue}`, 4.5]),
      ['--color-edge', '--color-canvas', 3],
      ['--color-focus', '--color-canvas', 3],
      ['--color-focus', '--color-surface', 3],
    ] as [string, string, number][];
    for (const [front, back, least] of pairs) {
      const found = contrast(colors[front] ?? '', colors[back] ?? '');
      expect(found, `${front} on ${back}`).toBeGreaterThanOrEqual(least);
    }
  });
});
