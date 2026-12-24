import { slugify } from '@devconnect/shared';

/**
 * How the text of a people search is read (docs/adr/0029). Pure functions; the one question for the
 * database, "which of these are skills?", is asked by the service between the two steps.
 */

/** At most this many words, unless the whole text is a skill's name. */
export const MAX_PEOPLE_WORDS = 6;

export type PeopleText = {
  /** Lower case, without a leading "@": compared with usernames as a whole. */
  text: string;
  words: string[];
};

export type PeopleTextProblem = 'email' | 'no_words';

/** One thing a person must match. `exact`: the word (or words) are exactly the name of a skill. */
export type PeopleTerm = { word: string; key: string; exact: boolean };

/** "@" and its full-width and small forms: trigrams treat all of them the same. */
const LEADING_AT = /^[@＠﹫]/;
const AT_INSIDE_A_WORD = /[^\s,;/&|@＠﹫][@＠﹫]/;

/** Step 1: the words, or why the text can't be searched. */
export function readPeopleText(q: string): PeopleText | PeopleTextProblem {
  const text = q.trim().toLowerCase().replace(LEADING_AT, '').trim();
  // Someone's username is often the first part of their email address, so an address would find them.
  if (AT_INSIDE_A_WORD.test(text)) return 'email';
  const all = [...new Set(text.split(/[\s,;/&|]+/))].filter((word) => /[\p{L}\p{N}]/u.test(word));
  const words = all.filter((word) => word !== 'and' && word !== 'or');
  if (all.length === 0) return 'no_words';
  return { text, words: words.length > 0 ? words : all };
}

/**
 * A skill's identity without its hyphens, so "node js", "Node.js" and "nodejs" are one skill. Empty
 * when slugify() would drop a letter or digit: "प्रिया react" must not count as the skill "react".
 */
export function skillKey(text: string): string {
  const letters = text.normalize('NFKD').match(/[\p{L}\p{N}]/gu) ?? [];
  if (letters.some((letter) => slugify(letter) === '')) return '';
  return slugify(text).replaceAll('-', '');
}

/** Neighbouring words from `start` up to `end` (exclusive), as one text. */
const run = (words: readonly string[], start: number, end: number) =>
  words.slice(start, end).join(' ');

/** Every key that could turn out to be a skill: the whole text and each run of neighbours. */
export function possibleSkillKeys({ text, words }: PeopleText): string[] {
  const keys = new Set([skillKey(text)]);
  if (words.length <= MAX_PEOPLE_WORDS) {
    for (let start = 0; start < words.length; start += 1) {
      for (let end = start + 1; end <= words.length; end += 1) {
        keys.add(skillKey(run(words, start, end)));
      }
    }
  }
  keys.delete('');
  return [...keys];
}

/**
 * Step 2: the terms, given the keys that are skills. From left to right, the longest run that is a
 * skill becomes one exact term ("react native python" is React Native and Python, not React).
 */
export function toPeopleTerms(
  { text, words }: PeopleText,
  skillKeys: ReadonlySet<string>,
): PeopleTerm[] | 'too_many_words' {
  const whole = skillKey(text);
  if (skillKeys.has(whole)) return [{ word: text, key: whole, exact: true }];
  if (words.length > MAX_PEOPLE_WORDS) return 'too_many_words';

  const terms: PeopleTerm[] = [];
  let start = 0;
  while (start < words.length) {
    let end = words.length;
    while (end > start && !skillKeys.has(skillKey(run(words, start, end)))) end -= 1;
    const exact = end > start;
    if (!exact) end = start + 1;
    const word = run(words, start, end);
    terms.push({ word, key: skillKey(word), exact });
    start = end;
  }
  return terms;
}
