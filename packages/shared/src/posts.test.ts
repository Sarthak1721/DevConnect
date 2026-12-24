import { describe, expect, it } from 'vitest';
import {
  BIDI_CONTROLS_MESSAGE,
  isPossiblePostId,
  postContentSchema,
  postUpdateSchema,
  IMAGE_GONE_MESSAGE,
  postCreateSchema,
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

describe('the image of a post', () => {
  const create = (image: unknown) => postCreateSchema.safeParse({ content: 'x', image });
  const update = (image: unknown) =>
    postUpdateSchema.safeParse({ content: 'x', expectedEditedAt: null, image });

  it('is an upload with or without a description', () => {
    expect(create(undefined).success).toBe(true);
    expect(create({ uploadId: ID }).data?.image).toEqual({ uploadId: ID });
    expect(create({ uploadId: ID, alt: '  A terminal ' }).data?.image?.alt).toBe('A terminal');
    expect(create({ uploadId: ID, alt: '   ' }).data?.image?.alt).toBeNull();
    for (const image of [null, {}, { alt: 'x' }, { uploadId: ID, url: 'x' }]) {
      expect(create(image).success).toBe(false);
    }
  });

  it('can also be removed or described in an edit', () => {
    expect(update(null).data?.image).toBeNull();
    expect(update({ alt: null }).data?.image).toEqual({ alt: null });
    expect(update({ uploadId: ID }).success).toBe(true);
    expect(update({}).success).toBe(false);
  });

  it('says what is wrong, and where', () => {
    const issue = (image: unknown) => {
      const [first] = create(image).error?.issues ?? [];
      return [first?.path.join('.'), first?.message];
    };
    expect(issue({ uploadId: 'nope' })).toEqual(['image.uploadId', IMAGE_GONE_MESSAGE]);
    const alt = (text: string) => issue({ uploadId: ID, alt: text });
    expect(create({ uploadId: ID, alt: '😀'.repeat(500) }).success).toBe(true);
    expect(alt('😀'.repeat(501))).toEqual(['image.alt', 'Use at most 500 characters.']);
    expect(alt('two\nlines')).toEqual(['image.alt', 'Remove line breaks and control characters.']);
    expect(alt('a\u202Eb')).toEqual(['image.alt', BIDI_CONTROLS_MESSAGE]);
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
