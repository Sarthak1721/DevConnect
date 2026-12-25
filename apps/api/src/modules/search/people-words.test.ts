import { slugify } from '@devconnect/shared';
import { describe, expect, it } from 'vitest';
import { possibleSkillKeys, readPeopleText, skillKey, toPeopleTerms } from './people-words';

const SKILLS = [
  ...['Java', 'JavaScript', 'Node.js', 'React', 'React Native', 'Python', 'Ruby', 'Ruby on Rails'],
  ...['C', 'C++', 'C#', 'UI/UX', '.NET', 'Domain Driven Design With Event Sourcing'],
];
const KEYS = new Set(SKILLS.map((name) => slugify(name).replaceAll('-', '')));

/** Exact terms in [brackets], as the service would build them. */
function read(q: string): string[] | string {
  const text = readPeopleText(q);
  if (typeof text === 'string') return text;
  const terms = toPeopleTerms(text, new Set(possibleSkillKeys(text).filter((k) => KEYS.has(k))));
  if (typeof terms === 'string') return terms;
  return terms.map(({ word, exact }) => (exact ? `[${word}]` : word));
}

describe('the words of a people search', () => {
  it.each([
    ['Priya Nair', ['priya', 'nair']],
    ['priya PRIYA', ['priya']],
    ['@Aarav-Mehta', ['aarav-mehta']],
    ['＠aarav', ['aarav']],
    ['java', ['[java]']],
    ['java script', ['[java script]']],
    ['node js', ['[node js]']],
    ['Node.js', ['[node.js]']],
    ['nodejs', ['[nodejs]']],
    ['react native python', ['[react native]', '[python]']],
    ['ruby on rails and postgres', ['[ruby on rails]', 'postgres']],
    ['priya c++', ['priya', '[c++]']],
    ['UI/UX, C/C++', ['[ui ux]', '[c]', '[c++]']],
    ['priya, react & node.js', ['priya', '[react]', '[node.js]']],
    ['.net developer', ['[.net]', 'developer']],
    ['प्रिया react', ['प्रिया', '[react]']],
    ['Ольга python', ['ольга', '[python]']],
    ['and', ['and']],
    ['java or !!!', ['[java]']],
    ['a b c d e f', ['a', 'b', '[c]', 'd', 'e', 'f']],
    ['domain driven design with event sourcing', ['[domain driven design with event sourcing]']],
  ])('%s', (q, terms) => {
    expect(read(q)).toEqual(terms);
  });

  it('takes a skill of more than 6 words as a whole', () => {
    const name = 'a very long skill name of seven words';
    const text = readPeopleText(name);
    if (typeof text === 'string') throw new Error(text);
    expect(possibleSkillKeys(text)).toEqual([skillKey(name)]);
    expect(toPeopleTerms(text, new Set([skillKey(name)]))).toHaveLength(1);
    expect(toPeopleTerms(text, new Set())).toBe('too_many_words');
  });

  it.each([
    ['!!!', 'no_words'],
    ['@', 'no_words'],
    ['a b c d e f g', 'too_many_words'],
    ['asha@example.com', 'email'],
    ['@asha@example.com', 'email'],
    ['priya asha＠example.com', 'email'],
  ])('refuses %s', (q, problem) => {
    expect(read(q)).toBe(problem);
  });

  it('asks about at most 21 runs of 6 words', () => {
    const text = readPeopleText('a b c d e f');
    if (typeof text === 'string') throw new Error(text);
    expect(possibleSkillKeys(text)).toHaveLength(21);
  });
});

describe('skillKey', () => {
  it('reads accents, but never drops a letter it cannot write', () => {
    expect(skillKey('Español')).toBe('espanol');
    expect(skillKey('Straße')).toBe('strasse');
    expect(skillKey('C++')).toBe('cplusplus');
    expect(skillKey('react 한국')).toBe('');
    expect(skillKey('!!!')).toBe('');
  });
});
