import { describe, expect, it } from 'vitest';
import { parseInline, parsePostContent, postExcerpt } from './post-content';

const FENCE = '```';

describe('parsePostContent', () => {
  it('leaves plain text alone, line breaks included', () => {
    expect(parsePostContent('one\n\ntwo')).toEqual([
      { kind: 'text', parts: [{ kind: 'text', value: 'one\n\ntwo' }] },
    ]);
  });

  it('opens a block on a fence with a language tag, even when indented', () => {
    expect(parsePostContent(`Fix:\n  ${FENCE}ts\nconst x = 1;\n${FENCE}\nDone.`)).toEqual([
      { kind: 'text', parts: [{ kind: 'text', value: 'Fix:' }] },
      { kind: 'code', language: 'ts', code: 'const x = 1;' },
      { kind: 'text', parts: [{ kind: 'text', value: 'Done.' }] },
    ]);
  });

  it('accepts the tag characters _ + # . - and at most 20 of them', () => {
    expect(parsePostContent(`${FENCE}c++\nx\n${FENCE}`)[0]).toMatchObject({ language: 'c++' });
    expect(parsePostContent(`${FENCE}objective-c.h#_\nx\n${FENCE}`)[0]).toMatchObject({
      language: 'objective-c.h#_',
    });
    expect(parsePostContent(`${FENCE}${'a'.repeat(21)}\nx`)[0]).toMatchObject({ kind: 'text' });
  });

  it('keeps a fence followed by other text, or a tag after a space, as text', () => {
    for (const line of [`${FENCE}js is fun`, `${FENCE} ts`, `${FENCE}ts{}`]) {
      expect(parsePostContent(line)[0]?.kind, line).toBe('text');
    }
  });

  it('keeps code lines verbatim, indentation and backticks included', () => {
    expect(parsePostContent(`${FENCE}\n  if (a) {\n    \`x\`\n  }\n${FENCE}`)).toEqual([
      { kind: 'code', language: null, code: '  if (a) {\n    `x`\n  }' },
    ]);
  });

  it('runs an unclosed block to the end of the post', () => {
    expect(parsePostContent(`x\n${FENCE}\ny\nz`)).toEqual([
      { kind: 'text', parts: [{ kind: 'text', value: 'x' }] },
      { kind: 'code', language: null, code: 'y\nz' },
    ]);
  });

  it('keeps an empty block, and two blocks in a row stay separate', () => {
    expect(parsePostContent(`${FENCE}\n${FENCE}`)).toEqual([
      { kind: 'code', language: null, code: '' },
    ]);
    expect(parsePostContent(`${FENCE}sql\na\n${FENCE}\n${FENCE}go\nb\n${FENCE}`)).toEqual([
      { kind: 'code', language: 'sql', code: 'a' },
      { kind: 'code', language: 'go', code: 'b' },
    ]);
  });

  it('closes a block only on a line that is exactly ``` once trimmed', () => {
    expect(parsePostContent(`${FENCE}\na\n${FENCE}ts\n  ${FENCE}  `)).toEqual([
      { kind: 'code', language: null, code: `a\n${FENCE}ts` },
    ]);
  });
});

describe('parseInline', () => {
  it('turns backtick pairs into inline code', () => {
    expect(parseInline('use `tabIndex={0}` on <pre>')).toEqual([
      { kind: 'text', value: 'use ' },
      { kind: 'code', value: 'tabIndex={0}' },
      { kind: 'text', value: ' on <pre>' },
    ]);
  });

  it('handles inline code at the start and the end of a line', () => {
    expect(parseInline('`a` and `b`')).toEqual([
      { kind: 'code', value: 'a' },
      { kind: 'text', value: ' and ' },
      { kind: 'code', value: 'b' },
    ]);
  });

  it('keeps a lone backtick, an empty pair, and a pair across a line break as text', () => {
    expect(parseInline('a ` b')).toEqual([{ kind: 'text', value: 'a ` b' }]);
    expect(parseInline('an empty `` pair')).toEqual([{ kind: 'text', value: 'an empty `` pair' }]);
    expect(parseInline('`a\nb`')).toEqual([{ kind: 'text', value: '`a\nb`' }]);
  });

  it('pairs left to right: the third backtick has no partner', () => {
    expect(parseInline('`a` `b')).toEqual([
      { kind: 'code', value: 'a' },
      { kind: 'text', value: ' `b' },
    ]);
  });
});

describe('postExcerpt', () => {
  it('leaves code blocks out, keeps inline code text, collapses whitespace', () => {
    expect(
      postExcerpt(`Fix for \`npm ci\`:\n\n${FENCE}sh\nrm -rf node_modules\n${FENCE}\nWorks.`),
    ).toBe('Fix for npm ci: Works.');
  });

  it('cuts by code points with an ellipsis, never inside an emoji', () => {
    const excerpt = postExcerpt(`${'😀'.repeat(200)}`, 160);
    expect(Array.from(excerpt)).toHaveLength(160);
    expect(excerpt.endsWith('😀…')).toBe(true);
  });

  it('is empty for a post that is only code', () => {
    expect(postExcerpt(`${FENCE}\nx\n${FENCE}`)).toBe('');
  });
});
