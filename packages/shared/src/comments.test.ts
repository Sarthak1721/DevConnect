import { describe, expect, it } from 'vitest';
import {
  COMMENT_MAX_LENGTH,
  commentContentSchema,
  commentCreateSchema,
  isPossibleCommentId,
} from './comments';
import { BIDI_CONTROLS_MESSAGE, postContentSchema } from './posts';

const ID = '01953f2a-7c1e-7b40-9a11-3c5d2e8f4a10';

function problem(content: string): string | undefined {
  return commentContentSchema.safeParse(content).error?.issues[0]?.message;
}

describe('commentContentSchema', () => {
  it('trims and turns \\r\\n into \\n', () => {
    expect(commentContentSchema.parse('  a\r\nb  ')).toBe('a\nb');
  });

  it('requires a character after trimming', () => {
    expect(problem(' \n\t ')).toBe('Fill in this field.');
  });

  it('counts code points: 1,000 emoji fit, 1,001 do not', () => {
    expect(COMMENT_MAX_LENGTH).toBe(1000);
    expect(problem('😀'.repeat(1000))).toBeUndefined();
    expect(problem('😀'.repeat(1001))).toBe('Use at most 1000 characters.');
  });

  it.each(['\u202a', '\u202e', '\u2066', '\u2069'])('refuses the bidi control %j', (character) => {
    expect(problem(`x ${character}y`)).toBe(BIDI_CONTROLS_MESSAGE);
  });

  it.each(['\u2029', '\u202f', '\u2065', '\u206a', '\u061c', '\u200e', '\u200f'])(
    'accepts %j, a neighbour of those ranges or a right-to-left mark',
    (character) => {
      expect(problem(`a${character}b`)).toBeUndefined();
    },
  );

  it('accepts the six-character text \\u202E (only the real character is refused)', () => {
    const pasted = String.raw`const rlo = '\u202E';`;
    expect(commentContentSchema.parse(pasted)).toBe(pasted);
  });

  it('applies the same character rules as a post (one shared rule)', () => {
    const samples = ['ok', 'a\tb\nc', 'a\u0001b', 'a\u202eb', 'a\u2067b', 'half \ud83d', ' '];
    for (const sample of samples) {
      const asComment = commentContentSchema.safeParse(sample).error?.issues[0]?.message;
      const asPost = postContentSchema.safeParse(sample).error?.issues[0]?.message;
      expect(asComment, JSON.stringify(sample)).toBe(asPost);
    }
  });
});

describe('commentCreateSchema', () => {
  it('takes content, with an optional parentId', () => {
    expect(commentCreateSchema.parse({ content: ' hi ' })).toEqual({ content: 'hi' });
    expect(commentCreateSchema.parse({ content: 'hi', parentId: ID })).toEqual({
      content: 'hi',
      parentId: ID,
    });
  });

  it.each([ID.toUpperCase(), `${ID}0`, '', 42, null])('refuses the parentId %j', (parentId) => {
    const result = commentCreateSchema.safeParse({ content: 'hi', parentId });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['parentId']);
  });

  it('is strict: no other fields', () => {
    expect(commentCreateSchema.safeParse({ content: 'hi', postId: ID }).success).toBe(false);
  });
});

describe('isPossibleCommentId', () => {
  it('accepts lower-case UUIDs only', () => {
    expect(isPossibleCommentId(ID)).toBe(true);
    expect(isPossibleCommentId(ID.toUpperCase())).toBe(false);
  });
});
