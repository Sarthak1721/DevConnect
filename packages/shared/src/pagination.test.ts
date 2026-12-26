import { describe, expect, it } from 'vitest';
import {
  decodeCursor,
  decodeCursorText,
  encodeCursor,
  encodeCursorText,
  isPossibleUuid,
  listQuerySchema,
  readCursorInt,
} from './pagination';

const ID = '01953f2a-7c1e-7b40-9a11-3c5d2e8f4a10';

describe('isPossibleUuid', () => {
  it('accepts lower-case UUIDs only', () => {
    expect(isPossibleUuid(ID)).toBe(true);
    expect(isPossibleUuid(ID.toUpperCase())).toBe(false);
    expect(isPossibleUuid(`${ID}0`)).toBe(false);
    expect(isPossibleUuid('')).toBe(false);
    expect(isPossibleUuid(undefined)).toBe(false);
  });
});

describe('keyset cursor', () => {
  const cursor = { createdAt: '2026-12-19T09:30:00.123Z', id: ID };

  it('round-trips, and is base64url without padding', () => {
    const encoded = encodeCursor(cursor);
    expect(encoded).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeCursor(encoded)).toEqual(cursor);
  });

  it.each([
    ['empty', ''],
    ['not base64url', 'abc+/def'],
    ['padded', `${encodeCursor(cursor)}=`],
    ['too long', 'A'.repeat(129)],
    // 82 characters + 3 = 85: a length no byte count produces (85 % 4 === 1).
    ['a single trailing character', `${encodeCursor(cursor)}AAA`],
  ])('refuses a cursor that is %s', (_label, value) => {
    expect(decodeCursor(value)).toBeNull();
  });

  it('refuses a tampered cursor', () => {
    const encoded = encodeCursor(cursor);
    const tampered = `${encoded.slice(0, 10)}${encoded[10] === 'A' ? 'B' : 'A'}${encoded.slice(11)}`;
    expect(decodeCursor(tampered)).toBeNull();
  });

  /** A cursor around any text: encodeCursor joins the two parts with "|". */
  function encodeText(text: string): string {
    const bar = text.indexOf('|');
    return encodeCursor({ createdAt: text.slice(0, bar), id: text.slice(bar + 1) });
  }

  it.each([
    ['a date without milliseconds', `2026-12-19T09:30:00Z|${ID}`],
    ['a date that does not exist', `2026-02-30T09:30:00.000Z|${ID}`],
    // JavaScript has a year 0; Postgres doesn't, and would answer an error.
    ['the year 0000', `0000-01-01T00:00:00.000Z|${ID}`],
    ['a local time', `2026-12-19T09:30:00.123+01:00|${ID}`],
    ['an upper-case id', `2026-12-19T09:30:00.123Z|${ID.toUpperCase()}`],
    ['no id', '2026-12-19T09:30:00.123Z|'],
    ['an extra part', `2026-12-19T09:30:00.123Z|${ID}|x`],
    ['a number', `1734600000000|${ID}`],
  ])('refuses %s', (_label, text) => {
    expect(decodeCursor(encodeText(text))).toBeNull();
  });
});

describe('the text under every cursor', () => {
  const read = (text: string) => decodeCursorText(encodeCursorText([text]), 1);

  it('may be 128 characters long, and no longer', () => {
    // Three characters become four: 96 become exactly 128.
    expect(encodeCursorText(['x'.repeat(96)])).toHaveLength(128);
    expect(read('x'.repeat(96))).toEqual(['x'.repeat(96)]);
    expect(read('x'.repeat(97))).toBeNull();
  });

  it('holds printable ASCII only, from the space to "~"', () => {
    expect(read('from ~')).toEqual(['from ~']);
    expect(read('a\u001fb')).toBeNull();
    expect(read('a\u007fb')).toBeNull();
  });
});

describe('readCursorInt', () => {
  it('reads whole numbers that fit a Postgres int', () => {
    expect(readCursorInt('0')).toBe(0);
    expect(readCursorInt('2147483647')).toBe(2_147_483_647);
  });

  it.each(['', '007', '-1', '1e3', '2147483648'])('refuses %j', (value) => {
    expect(readCursorInt(value)).toBeNull();
  });
});

describe('listQuerySchema', () => {
  it('defaults to 20 rows and no cursor', () => {
    expect(listQuerySchema.parse({})).toEqual({ limit: 20 });
  });

  it('decodes the cursor', () => {
    const cursor = { createdAt: '2026-12-19T09:30:00.123Z', id: ID };
    expect(listQuerySchema.parse({ cursor: encodeCursor(cursor), limit: '50' })).toEqual({
      cursor,
      limit: 50,
    });
  });

  it.each(['0', '51', '-1', '1.5', 'abc', '', '007', ['1', '2']])('refuses limit %j', (limit) => {
    expect(listQuerySchema.safeParse({ limit }).success).toBe(false);
  });

  it('refuses a malformed cursor', () => {
    expect(listQuerySchema.safeParse({ cursor: 'nope' }).success).toBe(false);
  });
});
