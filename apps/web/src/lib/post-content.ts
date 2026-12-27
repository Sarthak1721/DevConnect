import { truncateCodePoints } from '@devconnect/shared';

/**
 * Posts are plain text with two additions (docs/adr/0019):
 *
 *  - Code blocks. A line that, once trimmed, is ``` optionally followed by a language tag (letters,
 *    digits, _ + # . -; at most 20) opens one. The next line that is only ``` closes it; an
 *    unclosed block runs to the end of the post. Fence lines aren't shown; the tag becomes a label.
 *    Three straight quotes, ''', do the same, because people type them, but only if a line that is only '''
 *    follows later: otherwise they are text. Inside one kind of fence, the other kind is code.
 *  - Inline code. Outside code blocks, `text between single backticks` on one line. A backtick
 *    without a partner stays a backtick.
 *
 * Nothing else is special: no Markdown emphasis, headings or links, and line breaks are kept. The
 * result is data, not HTML: the renderer turns it into React elements, which escape every
 * character, so no post can inject markup.
 */

export type Inline = { kind: 'text' | 'code'; value: string };

export type Block =
  { kind: 'text'; parts: Inline[] } | { kind: 'code'; language: string | null; code: string };

const OPENING_FENCE = /^(```|''')([A-Za-z0-9_+#.-]{1,20})?$/;
const QUOTES = "'''";

export function parsePostContent(content: string): Block[] {
  const blocks: Block[] = [];
  let textLines: string[] = [];
  let code: { fence: string | undefined; language: string | null; lines: string[] } | null = null;
  const lines = content.split('\n');
  const lastQuotes = lines.findLastIndex((line) => line.trim() === QUOTES);

  const flushText = () => {
    // People put an empty line before and after a code block. The block has its own distance, so these would only
    // show as a hole.
    while (textLines[0]?.trim() === '') textLines.shift();
    while (textLines.at(-1)?.trim() === '') textLines.pop();
    if (textLines.length > 0) {
      blocks.push({ kind: 'text', parts: parseInline(textLines.join('\n')) });
      textLines = [];
    }
  };

  for (const [index, line] of lines.entries()) {
    if (code) {
      if (line.trim() === code.fence) {
        blocks.push({ kind: 'code', language: code.language, code: code.lines.join('\n') });
        code = null;
      } else {
        code.lines.push(line); // verbatim: indentation matters in code
      }
      continue;
    }
    const fence = OPENING_FENCE.exec(line.trim());
    if (fence && (fence[1] !== QUOTES || index < lastQuotes)) {
      flushText();
      code = { fence: fence[1], language: fence[2] ?? null, lines: [] };
    } else {
      textLines.push(line);
    }
  }

  flushText();
  // An unclosed block runs to the end of the post.
  if (code) blocks.push({ kind: 'code', language: code.language, code: code.lines.join('\n') });
  return blocks;
}

/**
 * Inline code on each line, pairing backticks left to right. A pair never spans a line break, and
 * an empty pair (``) stays as written: there is nothing to show as code.
 */
export function parseInline(text: string): Inline[] {
  const parts: Inline[] = [];
  let plain = '';

  const lines = text.split('\n');
  lines.forEach((line, index) => {
    let rest = line;
    for (;;) {
      const open = rest.indexOf('`');
      const close = open < 0 ? -1 : rest.indexOf('`', open + 1);
      if (open < 0 || close < 0) break;
      if (close === open + 1) {
        // An empty pair: keep both backticks as text and look further along the line.
        plain += rest.slice(0, close + 1);
        rest = rest.slice(close + 1);
        continue;
      }
      plain += rest.slice(0, open);
      if (plain) parts.push({ kind: 'text', value: plain });
      plain = '';
      parts.push({ kind: 'code', value: rest.slice(open + 1, close) });
      rest = rest.slice(close + 1);
    }
    plain += rest;
    if (index < lines.length - 1) plain += '\n';
  });

  if (plain) parts.push({ kind: 'text', value: plain });
  return parts;
}

/**
 * A short plain-text summary for <meta name="description">: code blocks left out, the text of
 * inline code kept, whitespace collapsed, cut by code points (never inside an emoji) with "…", and
 * before a word rather than inside it (unless the word has more than 24 characters). Empty when the post is only code.
 */
export function postExcerpt(content: string, max = 160): string {
  const text = parsePostContent(content)
    .flatMap((block) => (block.kind === 'text' ? block.parts.map((part) => part.value) : [' ']))
    .join('')
    .replace(/\s+/gu, ' ')
    .trim();
  const short = truncateCodePoints(text, max, true);
  // Unchanged: a "…" at the end is the author's own.
  return short === text ? text : short.replace(/ [^ ]{0,24}…$/u, '…');
}
