/**
 * What the "Code" button does to a text, without a browser: which characters are replaced, by what, and what is
 * selected afterwards. components/posts/code-panel.tsx carries it out.
 */

export type CodeInsertion = {
  /** Replace the text between these two positions … */
  from: number;
  to: number;
  /** … with this one. */
  insert: string;
  /** Then select this, or put the cursor there when both are the same. */
  selection: [start: number, end: number];
};

/** The languages of the panel, and the tag each one writes after the fence. */
export const CODE_LANGUAGES = [
  { name: 'TypeScript', tag: 'ts' },
  { name: 'JavaScript', tag: 'js' },
  { name: 'Python', tag: 'py' },
  { name: 'Java', tag: 'java' },
  { name: 'C, C++', tag: 'cpp' },
  { name: 'Go', tag: 'go' },
  { name: 'Rust', tag: 'rust' },
  { name: 'SQL', tag: 'sql' },
  { name: 'Shell', tag: 'sh' },
  { name: 'JSON', tag: 'json' },
  { name: 'HTML', tag: 'html' },
  { name: 'CSS', tag: 'css' },
  { name: 'Other', tag: '' },
] as const;

/**
 * A block of its own. The selection, extended to whole lines, goes between two fences. With nothing selected, an
 * empty block takes the place of an empty line, or comes after the line with the cursor, and the cursor stands
 * in it.
 */
export function insertBlock(text: string, start: number, end: number, tag: string): CodeInsertion {
  const nothingSelected = start === end;
  // A selection that ends at the very start of a line doesn't mean that line.
  const last = !nothingSelected && text[end - 1] === '\n' ? end - 1 : end;
  // At 0 there is nothing before it; lastIndexOf would still look at the first character.
  const from = start === 0 ? 0 : text.lastIndexOf('\n', start - 1) + 1;
  const lineEnd = text.indexOf('\n', last);
  const to = lineEnd === -1 ? text.length : lineEnd;
  const lines = text.slice(from, to);

  if (nothingSelected) {
    const empty = lines.trim() === '';
    const opening = `${empty ? '' : '\n'}\`\`\`${tag}\n`;
    const at = empty ? from : to;
    const cursor = at + opening.length;
    return { from: at, to, insert: `${opening}\n\`\`\``, selection: [cursor, cursor] };
  }
  // Code with a ``` line of its own would close the block: ''' does the same job (lib/post-content.ts).
  const fence = /^\s*```\s*$/m.test(lines) ? "'''" : '```';
  const opening = `${fence}${tag}\n`;
  const codeStart = from + opening.length;
  return {
    from,
    to,
    insert: `${opening}${lines}\n${fence}`,
    selection: [codeStart, codeStart + lines.length],
  };
}

/** A name in a sentence: `between backticks`. A pair never spans two lines, so each line gets its own. */
export function insertInline(text: string, start: number, end: number): CodeInsertion {
  if (start === end) {
    return { from: start, to: end, insert: '``', selection: [start + 1, start + 1] };
  }
  const selected = text.slice(start, end);
  const insert = selected
    .split('\n')
    .map((line) => (line.trim() === '' ? line : `\`${line}\``))
    .join('\n');
  // One line: the text itself stays selected. Several: all of it, backticks included.
  const inside = selected.includes('\n') || insert === selected ? 0 : 1;
  return {
    from: start,
    to: end,
    insert,
    selection: [start + inside, start + insert.length - inside],
  };
}
