import { describe, expect, it } from 'vitest';
import {
  BIDI_CONTROLS_MESSAGE,
  decodePostCursor,
  encodePostCursor,
  isPossiblePostId,
  postContentSchema,
  postListQuerySchema,
  postUpdateSchema,
} from './posts';

const ID = '01953f2a-7c1e-7b40-9a11-3c5d2e8f4a10';

function problem(content: string): string | undefined {
  return postContentSchema.safeParse(content).error?.issues[0]?.message;
}

describe('postContentSchema', () => {
  it('trims, and turns Windows line endings into \\n', () => {
    expect(postContentSchema.parse('  line one\r\nline two\r  ')).toBe('line one\nline two');
  });

  it('requires a character after trimming', () => {
    expect(problem(' \n\t ')).toBe('Fill in this field.');
  });

  it('counts code points: 3,000 emoji fit, 3,001 do not', () => {
    expect(problem('😀'.repeat(3000))).toBeUndefined();
    expect(problem('😀'.repeat(3001))).toBe('Use at most 3000 characters.');
  });

  it('keeps tabs and line breaks, refuses other control characters', () => {
    expect(postContentSchema.parse('a\tb\nc')).toBe('a\tb\nc');
    for (const control of ['\u0000', '\u0001', '\u0008', '\u000b', '\u001f', '\u007f', '\u009f']) {
      expect(problem(`a${control}b`), JSON.stringify(control)).toBe('Remove control characters.');
    }
  });

  it.each(['\u202a', '\u202e', '\u2066', '\u2069'])(
    'refuses the bidi control %j (an edge of a refused range)',
    (character) => {
      expect(problem(`const ok = 1; ${character}// hidden`)).toBe(BIDI_CONTROLS_MESSAGE);
    },
  );

  it.each(['\u2029', '\u202f', '\u2065', '\u206a', '\u061c', '\u200e', '\u200f'])(
    'accepts %j, a neighbour of those ranges or a right-to-left mark',
    (character) => {
      expect(problem(`a${character}b`)).toBeUndefined();
    },
  );

  it('accepts escapes written out as plain text: only the real characters are refused', () => {
    // A backslash followed by "u202E" is six ordinary characters, as in pasted code.
    const pasted = String.raw`const rlo = '\u202E'; path = 'C:\Users\dev'; print("a\nb")`;
    expect(pasted).toContain('\\u202E');
    expect(postContentSchema.parse(pasted)).toBe(pasted);
  });

  it('refuses lone surrogates', () => {
    expect(problem('half an emoji \ud83d')).toBe('Remove the invalid characters.');
  });
});

describe('postUpdateSchema', () => {
  it('takes the editedAt the editor loaded: an ISO instant with milliseconds, or null', () => {
    expect(
      postUpdateSchema.parse({ content: 'x', expectedEditedAt: '2026-12-19T09:30:00.123Z' }),
    ).toEqual({ content: 'x', expectedEditedAt: '2026-12-19T09:30:00.123Z' });
    expect(postUpdateSchema.parse({ content: 'x', expectedEditedAt: null }).expectedEditedAt).toBe(
      null,
    );
  });

  it.each([undefined, '2026-12-19T09:30:00Z', '2026-12-19T09:30:00.123+01:00', 'yesterday'])(
    'refuses expectedEditedAt %j',
    (expectedEditedAt) => {
      expect(postUpdateSchema.safeParse({ content: 'x', expectedEditedAt }).success).toBe(false);
    },
  );

  it('refuses unknown fields', () => {
    expect(
      postUpdateSchema.safeParse({ content: 'x', expectedEditedAt: null, authorId: ID }).success,
    ).toBe(false);
  });
});

describe('isPossiblePostId', () => {
  it('accepts lower-case UUIDs only', () => {
    expect(isPossiblePostId(ID)).toBe(true);
    expect(isPossiblePostId(ID.toUpperCase())).toBe(false);
    expect(isPossiblePostId(`${ID}0`)).toBe(false);
    expect(isPossiblePostId('../etc/passwd')).toBe(false);
    expect(isPossiblePostId(42)).toBe(false);
  });
});

describe('post cursor', () => {
  const cursor = { createdAt: '2026-12-19T09:30:00.123Z', id: ID };

  it('round-trips, and is base64url without padding', () => {
    const encoded = encodePostCursor(cursor);
    expect(encoded).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodePostCursor(encoded)).toEqual(cursor);
  });

  it.each([
    ['empty', ''],
    ['not base64url', 'abc+/def'],
    ['padded', `${encodePostCursor(cursor)}=`],
    ['too long', 'A'.repeat(129)],
    // 82 characters + 3 = 85: a length no byte count produces (85 % 4 === 1).
    ['a single trailing character', `${encodePostCursor(cursor)}AAA`],
  ])('refuses a cursor that is %s', (_label, value) => {
    expect(decodePostCursor(value)).toBeNull();
  });

  it('refuses a tampered cursor', () => {
    const encoded = encodePostCursor(cursor);
    const tampered = `${encoded.slice(0, 10)}${encoded[10] === 'A' ? 'B' : 'A'}${encoded.slice(11)}`;
    expect(decodePostCursor(tampered)).toBeNull();
  });

  /** A cursor around any text: encodePostCursor joins the two parts with "|". */
  function encodeText(text: string): string {
    const bar = text.indexOf('|');
    return encodePostCursor({ createdAt: text.slice(0, bar), id: text.slice(bar + 1) });
  }

  it.each([
    ['a date without milliseconds', `2026-12-19T09:30:00Z|${ID}`],
    ['a date that does not exist', `2026-02-30T09:30:00.000Z|${ID}`],
    ['a local time', `2026-12-19T09:30:00.123+01:00|${ID}`],
    ['an upper-case id', `2026-12-19T09:30:00.123Z|${ID.toUpperCase()}`],
    ['no id', '2026-12-19T09:30:00.123Z|'],
    ['an extra part', `2026-12-19T09:30:00.123Z|${ID}|x`],
    ['a number', `1734600000000|${ID}`],
  ])('refuses %s', (_label, text) => {
    expect(decodePostCursor(encodeText(text))).toBeNull();
  });
});

describe('postListQuerySchema', () => {
  it('defaults to 20 posts and no cursor', () => {
    expect(postListQuerySchema.parse({})).toEqual({ limit: 20 });
  });

  it('decodes the cursor', () => {
    const cursor = { createdAt: '2026-12-19T09:30:00.123Z', id: ID };
    expect(postListQuerySchema.parse({ cursor: encodePostCursor(cursor), limit: '50' })).toEqual({
      cursor,
      limit: 50,
    });
  });

  it.each(['0', '51', '-1', '1.5', 'abc', '', '007', ['1', '2']])('refuses limit %j', (limit) => {
    expect(postListQuerySchema.safeParse({ limit }).success).toBe(false);
  });

  it('refuses a malformed cursor', () => {
    expect(postListQuerySchema.safeParse({ cursor: 'nope' }).success).toBe(false);
  });
});
