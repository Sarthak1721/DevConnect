import { describe, expect, it } from 'vitest';
import { type CodeInsertion, insertBlock, insertInline } from './insert-code';
import { parsePostContent } from './post-content';

/** A text with its selection: "a[b]c", or "a|b" for a cursor. */
function read(marked: string): [string, number, number] {
  const cursor = marked.indexOf('|');
  if (cursor >= 0) return [marked.replace('|', ''), cursor, cursor];
  const start = marked.indexOf('[');
  const end = marked.indexOf(']') - 1;
  return [marked.replace(/[[\]]/g, ''), start, end];
}

function show(text: string, { from, to, insert, selection: [a, b] }: CodeInsertion): string {
  const after = text.slice(0, from) + insert + text.slice(to);
  if (a === b) return `${after.slice(0, a)}|${after.slice(a)}`;
  return `${after.slice(0, a)}[${after.slice(a, b)}]${after.slice(b)}`;
}

const block = (marked: string, tag = 'ts') => {
  const [text, start, end] = read(marked);
  return show(text, insertBlock(text, start, end, tag));
};
const inline = (marked: string) => {
  const [text, start, end] = read(marked);
  return show(text, insertInline(text, start, end));
};

describe('insertBlock', () => {
  it.each([
    ['an empty text', '|', '```ts\n|\n```'],
    ['an empty line', 'a\n|\nb', 'a\n```ts\n|\n```\nb'],
    ['an empty first line', '|\nb', '```ts\n|\n```\nb'],
    ['the end of a line', 'a|', 'a\n```ts\n|\n```'],
    ['the middle of a line: the line stays whole', 'one t|wo\nb', 'one two\n```ts\n|\n```\nb'],
  ])('puts an empty block at %s, with the cursor in it', (_, before, after) => {
    expect(block(before)).toBe(after);
  });

  it.each([
    ['a whole text', '[x = 1]', '```ts\n[x = 1]\n```'],
    ['part of a line', 'a\nx [= 1];\nb', 'a\n```ts\n[x = 1;]\n```\nb'],
    ['parts of two lines', 'a\nx[1\ny]2\nb', 'a\n```ts\n[x1\ny2]\n```\nb'],
    ['a line with its line break', 'a\n[x\n]b', 'a\n```ts\n[x]\n```\nb'],
  ])('puts fences around %s', (_, before, after) => {
    expect(block(before)).toBe(after);
  });

  it('writes no tag for "Other"', () => {
    expect(block('[x]', '')).toBe('```\n[x]\n```');
  });

  it('takes the other fence for code that has one in it, so that all of it stays one block', () => {
    const text = '# Title\n```\nx\n```';
    const { insert } = insertBlock(text, 0, text.length, 'md');
    expect(parsePostContent(insert)).toEqual([{ kind: 'code', language: 'md', code: text }]);
  });
});

describe('insertInline', () => {
  it.each([
    ['a cursor', 'a | b', 'a `|` b'],
    ['a selection', 'run [npm ci] now', 'run `[npm ci]` now'],
    ['two lines, each on its own', '[a\n\nb]', '[`a`\n\n`b`]'],
  ])('puts backticks around %s', (_, before, after) => {
    expect(inline(before)).toBe(after);
  });
});
