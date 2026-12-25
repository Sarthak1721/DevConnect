import { isPossibleUsername, skillNameSchema } from '@devconnect/shared';
import { describe, expect, it } from 'vitest';
import { FIRST_NAMES, LAST_NAMES, REALISTIC_SKILLS, wordsOf } from './realistic-data';

describe('the realistic seed lists', () => {
  it('are long enough, without repeats', () => {
    for (const [list, least] of [
      [FIRST_NAMES, 120],
      [LAST_NAMES, 100],
      [REALISTIC_SKILLS.map((skill) => skill.slug), 80],
    ] as const) {
      expect(new Set(list).size).toBe(list.length);
      expect(list.length).toBeGreaterThanOrEqual(least);
    }
  });

  it('make valid usernames, also with a number behind a repeated name', () => {
    const longest = (names: string[]) =>
      names.reduce((a, b) => (b.length > a.length ? b : a)).toLowerCase();
    expect(isPossibleUsername(`${longest(FIRST_NAMES)}-${longest(LAST_NAMES)}-99999`)).toBe(true);
    for (const name of [...FIRST_NAMES, ...LAST_NAMES]) expect(name).toMatch(/^[A-Z][a-z]+$/);
  });

  it('holds skills the API would accept, the ones search is measured with among them', () => {
    for (const { name, slug } of REALISTIC_SKILLS) {
      expect(skillNameSchema.parse(name)).toEqual({ name, slug });
    }
    expect(REALISTIC_SKILLS.map((skill) => skill.name)).toEqual(
      expect.arrayContaining([
        ...['C', 'C++', 'C#', '.NET', 'Java', 'JavaScript', 'React', 'React Native', 'Node.js'],
        ...['Embedded C', 'Machine Learning', 'Deep Learning', 'PostgreSQL', 'MySQL'],
      ]),
    );
  });
});

describe('wordsOf', () => {
  it('keeps the words in order and drops table lines and lone punctuation', () => {
    expect(wordsOf(['| a | `b.ts` |\n| --- | --- |', '— C++, 42'])).toEqual([
      'a',
      '`b.ts`',
      'C++,',
      '42',
    ]);
  });
});
