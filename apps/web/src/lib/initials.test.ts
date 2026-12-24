import { describe, expect, it } from 'vitest';
import { INITIALS_COLORS, INITIALS_TEXT_COLOR, initialsColorOf, initialsOf } from './initials';

describe('initialsOf', () => {
  it.each([
    ['Ada Lovelace', 'AL'],
    ['Ada King Lovelace', 'AL'],
    ['ada', 'A'],
    ['  Grace   Hopper ', 'GH'],
    ['émile zola', 'ÉZ'],
    ['e\u0301mile', 'E\u0301'],
    ['👩‍💻 Dev', '👩‍💻D'],
    ['山田 太郎', '山太'],
    ['Мария Кюри', 'МК'],
    ['محمد علي', 'مع'],
    ['', ''],
  ])('%j → %j', (name, initials) => {
    expect(initialsOf(name)).toBe(initials);
  });
});

/** WCAG 2 relative luminance of "#rrggbb". */
function luminance(color: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((start) => {
    const value = parseInt(color.slice(start, start + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

describe('initials colours', () => {
  it.each(INITIALS_COLORS)('%s has a contrast of at least 4.5:1 with the text', (color) => {
    const contrast = (luminance(INITIALS_TEXT_COLOR) + 0.05) / (luminance(color) + 0.05);
    expect(contrast).toBeGreaterThanOrEqual(4.5);
  });

  it('gives a username the same colour every time, and uses them all', () => {
    expect(initialsColorOf('ada')).toBe(initialsColorOf('ada'));
    const used = new Set(Array.from({ length: 200 }, (_, n) => initialsColorOf(`user-${n}`)));
    expect(used.size).toBe(INITIALS_COLORS.length);
  });
});
