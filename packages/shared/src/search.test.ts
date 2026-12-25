import { describe, expect, it } from 'vitest';
import { encodeCursor, encodeCursorText } from './pagination';
import {
  decodePeopleSearchCursor,
  decodePostSearchCursor,
  encodePeopleSearchCursor,
  encodePostSearchCursor,
  peopleSearchQuerySchema,
  postSearchQuerySchema,
  searchTextSchema,
} from './search';

const ID = '01953f2a-7c1e-7b40-9a11-3c5d2e8f4a10';
const AT = '2026-12-24T09:30:00.123Z';

describe('searchTextSchema', () => {
  it('trims, and turns every run of whitespace into one space', () => {
    expect(searchTextSchema.parse('  react \t\n native\u00a0 ')).toBe('react native');
  });

  it('counts code points: 100 emoji are fine, 101 are not', () => {
    expect(searchTextSchema.safeParse('😀'.repeat(100)).success).toBe(true);
    const long = searchTextSchema.safeParse('😀'.repeat(101));
    expect(long.error?.issues[0]?.message).toBe('Use at most 100 characters.');
  });

  it.each([undefined, '', '   ', ['a', 'b']])('asks for a text when it gets %j', (value) => {
    const result = searchTextSchema.safeParse(value);
    expect(result.error?.issues[0]?.message).toBe('Type something to search for.');
  });

  it.each(['a\u0000b', 'a\u0007b', 'a\ud800'])('refuses characters nobody types: %j', (value) => {
    expect(searchTextSchema.safeParse(value).success).toBe(false);
  });
});

describe('postSearchQuerySchema', () => {
  it('defaults to 20 best matches', () => {
    expect(postSearchQuerySchema.parse({ q: 'react' })).toEqual({
      q: 'react',
      sort: 'best',
      limit: 20,
    });
  });

  it('refuses an unknown or repeated order', () => {
    expect(postSearchQuerySchema.safeParse({ q: 'x', sort: 'oldest' }).success).toBe(false);
    expect(postSearchQuerySchema.safeParse({ q: 'x', sort: ['best', 'best'] }).success).toBe(false);
  });

  it("refuses a best match's cursor for the newest posts, and only there", () => {
    const best = encodePostSearchCursor({ score: 60793, createdAt: AT, id: ID });
    const newest = encodePostSearchCursor({ score: 0, createdAt: AT, id: ID });
    const read = (cursor: string, sort: string) =>
      postSearchQuerySchema.safeParse({ q: 'x', cursor, sort });
    expect(read(best, 'newest').error?.issues[0]?.path).toEqual(['cursor']);
    expect(read(best, 'best').success).toBe(true);
    expect(read(newest, 'newest').success).toBe(true);
  });
});

describe('search cursors', () => {
  const post = { score: 86545, createdAt: AT, id: ID };
  const person = { score: 11000, followerCount: 42, username: 'priya-nair' };

  it('round-trip', () => {
    expect(decodePostSearchCursor(encodePostSearchCursor(post))).toEqual(post);
    expect(decodePeopleSearchCursor(encodePeopleSearchCursor(person))).toEqual(person);
    const longest = { score: 2147483647, followerCount: 2147483647, username: 'a'.repeat(30) };
    expect(decodePeopleSearchCursor(encodePeopleSearchCursor(longest))).toEqual(longest);
  });

  it('are refused once a character changed', () => {
    const encoded = encodePostSearchCursor(post);
    expect(decodePostSearchCursor(`${encoded}=`)).toBeNull();
    // The first character carries the score's first digit, which stops being a digit.
    expect(decodePostSearchCursor(`A${encoded.slice(1)}`)).toBeNull();
  });

  it.each([
    ['too large for an int', ['2147483648', AT, ID]],
    ['far too large', ['99999999999999999999', AT, ID]],
    ['negative', ['-1', AT, ID]],
    ['a fraction', ['1.5', AT, ID]],
    ['written with a leading zero', ['01', AT, ID]],
    ['empty', ['', AT, ID]],
    ['followed by the year 0000', ['1', '0000-01-01T00:00:00.000Z', ID]],
    ['followed by a wrong id', ['1', AT, 'x']],
    ['followed by an extra part', ['1', AT, ID, 'x']],
  ])('refuse a score that is %s', (_label, parts) => {
    expect(decodePostSearchCursor(encodeCursorText(parts))).toBeNull();
  });

  it('refuse a follower count that is too large, and a user id for a username', () => {
    expect(decodePeopleSearchCursor(encodeCursorText([1, '2147483648', 'ada']))).toBeNull();
    expect(decodePeopleSearchCursor(encodeCursorText([1, 2, ID]))).toBeNull();
  });

  it("don't accept another list's cursor", () => {
    expect(decodePostSearchCursor(encodeCursor({ createdAt: AT, id: ID }))).toBeNull();
    expect(decodePostSearchCursor(encodePeopleSearchCursor(person))).toBeNull();
    expect(
      peopleSearchQuerySchema.safeParse({ q: 'x', cursor: encodePostSearchCursor(post) }).success,
    ).toBe(false);
  });
});
