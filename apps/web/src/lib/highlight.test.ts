import { describe, expect, it } from 'vitest';
import { highlight } from './highlight';

/** The coloured pieces, as "kind:text". */
const coloured = (language: string | null, code: string) =>
  highlight(language, code)
    .filter((piece) => piece.kind !== null)
    .map((piece) => `${piece.kind}:${piece.text}`);

const joined = (language: string | null, code: string) =>
  highlight(language, code)
    .map((piece) => piece.text)
    .join('');

describe('highlight', () => {
  it('colours comments, strings, numbers, keywords and called functions', () => {
    expect(coloured('ts', "const a = load('x', 42); // fast")).toEqual([
      'keyword:const',
      'name:load',
      "string:'x'",
      'number:42',
      'comment:// fast',
    ]);
  });

  it.each([
    ['SQL in capitals and in small letters', 'sql', 'SELECT 1 from t', ['SELECT', 'from']],
    ['a word that only looks like a keyword', 'ts', 'constant.iffy', []],
    ['a tag in JSX', 'tsx', 'return <Badge.Icon />', ['return', 'Badge.Icon']],
    ['a comparison and a type, which are no tags', 'tsx', 'a < b; c<string>', []],
    ['a tag in HTML', 'html', '<p>const</p>', ['p', 'p']],
  ])('finds the keywords: %s', (_case, language, code, keywords) => {
    const found = coloured(language, code).filter((piece) => piece.startsWith('keyword:'));
    expect(found).toEqual(keywords.map((word) => `keyword:${word}`));
  });

  it.each([
    ['a keyword inside a string', 'ts', '"return" + x', ['string:"return"']],
    ['an escaped quote', 'ts', String.raw`'it\'s' + 1`, [String.raw`string:'it\'s'`, 'number:1']],
    ['a string over several lines', 'py', "'''one\ntwo'''", ["string:'''one\ntwo'''"]],
    ['a doubled quote in SQL', 'sql', "'it''s'", ["string:'it''s'"]],
    ['a string without an end', 'ts', '"open\nlet', ['string:"open', 'keyword:let']],
    ['a comment without an end', 'css', '/* open\na', ['comment:/* open\na']],
    ['a lifetime in Rust, which is no string', 'rust', "&'a str, 'x'", ["string:'x'"]],
    ['a # inside a word of a shell command', 'sh', 'a#b # c', ['comment:# c']],
  ])('%s', (_case, language, code, expected) => {
    expect(coloured(language, code)).toEqual(expected);
  });

  it.each([null, 'brainfuck', 'constructor', '__proto__'])(
    'leaves code in one colour when the language is %s',
    (language) => {
      expect(highlight(language, 'return 1')).toEqual([{ kind: null, text: 'return 1' }]);
    },
  );

  it('never changes the text, whatever it is', () => {
    const pieces = [
      '"',
      "'",
      '`',
      '\\',
      '\n',
      '/*',
      '*/',
      '//',
      '#',
      '--',
      '<',
      '</',
      '>',
      '$',
      '{',
      ' ',
      'if',
      'x',
      '9',
      '👩‍💻',
      'é',
    ];
    // Not random: a test must fail for everyone or for nobody (a small linear congruential generator).
    let seed = 1;
    const next = (below: number) =>
      (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) % below;
    for (let round = 0; round < 3000; round += 1) {
      const code = Array.from({ length: 1 + next(30) }, () => pieces[next(pieces.length)]).join('');
      for (const language of [
        'ts',
        'tsx',
        'rust',
        'python',
        'sh',
        'sql',
        'json',
        'css',
        'html',
        'c',
      ]) {
        if (joined(language, code) !== code) expect(joined(language, code)).toBe(code);
      }
    }
  });
});
