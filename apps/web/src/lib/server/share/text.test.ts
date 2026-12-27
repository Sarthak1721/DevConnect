import { describe, expect, it } from 'vitest';
import { drawable } from './text';

describe('drawable', () => {
  it.each([
    ['plain text', 'Tomás Silva', 'Tomás Silva'],
    ['Polish letters', 'Łukasz Żółć', 'Łukasz Żółć'],
    ['an accent written as two characters', 'Zoe\u0301', 'Zoé'],
    ['emoji', 'Ada 👩‍💻 King 🇮🇳', 'Ada King'],
    ['arrows and comparisons', '200 ms → 20 ms, ≥ 3', '200 ms -> 20 ms, >= 3'],
    ['line breaks', 'one\n\n  two', 'one two'],
  ])('shows %s', (_case, text, shown) => {
    expect(drawable(text)).toBe(shown);
  });

  it.each([
    ['Hindi', 'मीरा कुलकर्णी'],
    ['one Greek letter', 'α-beta'],
    ['Arabic digits', '٣ things'],
    ['only emoji', '🎉🎉'],
    ['nothing', '  '],
  ])('says that it cannot show %s', (_case, text) => {
    expect(drawable(text)).toBeNull();
  });
});
