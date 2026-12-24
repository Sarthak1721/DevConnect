import { describe, expect, it } from 'vitest';
import {
  decodeFollowCursor,
  encodeFollowCursor,
  FOLLOW_STATES_MAX_USERNAMES,
  followListQuerySchema,
  followStatesQuerySchema,
} from './follows';
import { decodeCursor, encodeCursor, encodeCursorParts } from './pagination';

const names = (count: number) => Array.from({ length: count }, (_, n) => `user-${n}`);

describe('followStatesQuerySchema', () => {
  it('splits 1 to 50 comma-separated usernames, keeping their order', () => {
    expect(followStatesQuerySchema.parse({ usernames: 'mei-lin,ada' })).toEqual({
      usernames: ['mei-lin', 'ada'],
    });
    const fifty = names(FOLLOW_STATES_MAX_USERNAMES);
    expect(followStatesQuerySchema.parse({ usernames: fifty.join(',') }).usernames).toEqual(fifty);
  });

  it.each([
    ['missing', {}],
    ['empty', { usernames: '' }],
    ['51 usernames', { usernames: names(51).join(',') }],
    ['a malformed username', { usernames: 'ada,-nope' }],
    ['one too short', { usernames: 'me' }],
    ['upper case', { usernames: 'Ada' }],
    ['a trailing comma', { usernames: 'ada,' }],
    ['a space', { usernames: 'ada, mei-lin' }],
    ['a duplicate', { usernames: 'ada,ada' }],
    ['a repeated parameter', { usernames: ['ada', 'mei-lin'] }],
  ])('refuses %s', (_label, query) => {
    expect(followStatesQuerySchema.safeParse(query).success).toBe(false);
  });
});

describe('the follow list cursor', () => {
  const cursor = { createdAt: '2026-12-23T10:15:30.123Z', username: 'priya-nair' };
  const uuid = '01953f2a-7c1e-7b40-9a11-3c5d2e8f4a10';

  it('round-trips, also with the longest username', () => {
    expect(decodeFollowCursor(encodeFollowCursor(cursor))).toEqual(cursor);
    const longest = { ...cursor, username: 'a'.repeat(30) };
    expect(decodeFollowCursor(encodeFollowCursor(longest))).toEqual(longest);
  });

  it.each([
    ['empty', ''],
    ['not base64url', 'a+b/'],
    ['cut short', encodeFollowCursor(cursor).slice(0, -2)],
    ['padded', `${encodeFollowCursor(cursor)}=`],
    ['too long', 'A'.repeat(200)],
    ['a uuid where the username belongs', encodeCursorParts(cursor.createdAt, uuid)],
    ['an upper-case username', encodeCursorParts(cursor.createdAt, 'Priya')],
    ['no username', encodeCursorParts(cursor.createdAt, '')],
    ['a third part', encodeCursorParts(cursor.createdAt, 'ada|x')],
    ['no milliseconds', encodeCursorParts('2026-12-23T10:15:30Z', 'ada')],
    ['an impossible date', encodeCursorParts('2026-02-30T10:15:30.123Z', 'ada')],
  ])('refuses %s', (_label, value) => {
    expect(decodeFollowCursor(value)).toBeNull();
    expect(followListQuerySchema.safeParse({ cursor: value }).success).toBe(false);
  });

  it("isn't interchangeable with the id cursor of the other lists", () => {
    expect(decodeCursor(encodeFollowCursor(cursor))).toBeNull();
    expect(decodeFollowCursor(encodeCursor({ createdAt: cursor.createdAt, id: uuid }))).toBeNull();
  });

  it('defaults to 20 rows and refuses arrays', () => {
    expect(followListQuerySchema.parse({})).toEqual({ limit: 20 });
    expect(followListQuerySchema.safeParse({ cursor: ['a', 'b'] }).success).toBe(false);
  });
});
