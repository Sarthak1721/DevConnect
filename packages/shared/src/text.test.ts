import { describe, expect, it } from 'vitest';
import {
  findTextProblem,
  isWellFormedUtf16,
  normalizeText,
  nullableText,
  requiredText,
} from './text';

describe('isWellFormedUtf16', () => {
  it.each(['', 'plain', 'café', '😀 emoji pairs are fine', '日本語'])('accepts %j', (value) => {
    expect(isWellFormedUtf16(value)).toBe(true);
  });

  it.each([
    ['a lone high surrogate', 'abc\ud800'],
    ['a lone low surrogate', '\udc00abc'],
    ['a high surrogate followed by a letter', '\ud83dx'],
    ['two high surrogates', '\ud83d\ud83d'],
  ])('refuses %s', (_reason, value) => {
    expect(isWellFormedUtf16(value)).toBe(false);
  });
});

describe('findTextProblem', () => {
  it('counts code points, like char_length', () => {
    expect(findTextProblem('😀'.repeat(10), { max: 10 })).toBeUndefined();
    expect(findTextProblem('😀'.repeat(11), { max: 10 })).toBe('Use at most 10 characters.');
  });

  it('refuses line breaks in single-line text, accepts them in multi-line text', () => {
    expect(findTextProblem('a\nb', { max: 10 })).toBe('Remove line breaks and control characters.');
    expect(findTextProblem('a\nb\tc', { max: 10, multiline: true })).toBeUndefined();
    expect(findTextProblem('a\u0000b', { max: 10, multiline: true })).toBe(
      'Remove control characters.',
    );
  });
});

describe('normalizeText', () => {
  it('trims and, for multi-line text, unifies line endings', () => {
    expect(normalizeText('  a\r\nb\rc  ', true)).toBe('a\nb\nc');
    expect(normalizeText('  a  ')).toBe('a');
  });
});

describe('requiredText and nullableText', () => {
  it('requires a character after trimming', () => {
    expect(requiredText(5).safeParse('   ').success).toBe(false);
    expect(requiredText(5).parse(' ok ')).toBe('ok');
  });

  it('turns null and empty text into null', () => {
    const schema = nullableText(5);
    expect(schema.parse(null)).toBeNull();
    expect(schema.parse('   ')).toBeNull();
    expect(schema.parse(' hi ')).toBe('hi');
  });

  it('refuses lone surrogates', () => {
    expect(requiredText(5).safeParse('a\ud800').error?.issues[0]?.message).toBe(
      'Remove the invalid characters.',
    );
    expect(nullableText(5).safeParse('\udc00').success).toBe(false);
  });
});
