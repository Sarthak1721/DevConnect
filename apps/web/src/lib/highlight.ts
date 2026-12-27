/**
 * Colours for the code in posts: comments, strings, numbers, keywords, and the names of called functions.
 *
 * Roughly right is enough for a short example, so this is one pattern per family of languages instead of
 * a library with real grammars, which would weigh more than all the rest of a post's script. The text is
 * read once, from left to right, and never changed: the pieces, joined, are the text again. Code in a
 * language that isn't listed here keeps one colour.
 */

export type CodeKind = 'comment' | 'string' | 'number' | 'keyword' | 'name';

export type CodePiece = { kind: CodeKind | null; text: string };

type Rule = { pattern: RegExp; keywords: Set<string>; anyCase: boolean };

const words = (text: string) => new Set(text.split(' '));

const JS_WORDS = words(
  'as async await break case catch class const continue default delete do else enum export extends false finally for from function if implements import in instanceof interface let new null of private public readonly return satisfies static super switch this throw true try type typeof undefined var void while yield',
);

// The building blocks of the patterns. A string or comment that never ends runs to the end of the line, or
// of the text: a post may show only part of a file.
const SLASH_COMMENT = String.raw`\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)`;
const BLOCK_COMMENT = String.raw`\/\*[\s\S]*?(?:\*\/|$)`;
const DOUBLE = String.raw`"(?:\\.|[^"\\\n])*"?`;
const SINGLE = String.raw`'(?:\\.|[^'\\\n])*'?`;
const TEMPLATE = '`(?:\\\\.|[^`\\\\])*`?';
const NUMBER = String.raw`\b(?:0[xX][\da-fA-F_]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?)\b`;
const WORD = String.raw`[\p{L}_$][\p{L}\p{N}_$]*`;
const NOTHING = '(?!)';
/** In JSX, the name after "<", unless the "<" compares two values or follows the name of a type. */
const JSX_TAG = String.raw`(?<=(?<![\p{L}\p{N}_$)\]])<\/?)[\p{L}_$][\p{L}\p{N}_$.:-]*`;
const HTML_TAG = String.raw`(?<=<\/?)[\w:-]+`;

function rule(
  comment: string,
  string: string,
  keywords: Set<string>,
  { tag = NOTHING, word = WORD, number = NUMBER, anyCase = false } = {},
): Rule {
  const pattern = `(?<comment>${comment})|(?<string>${string})|(?<number>${number})|(?<tag>${tag})|(?<word>${word})`;
  return { pattern: new RegExp(pattern, 'gu'), keywords, anyCase };
}

const RULES = {
  js: rule(SLASH_COMMENT, `${TEMPLATE}|${DOUBLE}|${SINGLE}`, JS_WORDS),
  jsx: rule(SLASH_COMMENT, `${TEMPLATE}|${DOUBLE}|${SINGLE}`, JS_WORDS, { tag: JSX_TAG }),
  java: rule(
    SLASH_COMMENT,
    `${DOUBLE}|${SINGLE}`,
    words(
      'abstract boolean break byte case catch char class const continue default do double else enum extends false final finally float for fun if implements import int interface long new null object override package private protected public record return short static super switch this throw throws true try val var void when while',
    ),
  ),
  go: rule(
    SLASH_COMMENT,
    `${TEMPLATE}|${DOUBLE}|${SINGLE}`,
    words(
      'break case chan const continue default defer else false for func go goto if import interface map nil package range return select struct switch true type var',
    ),
  ),
  rust: rule(
    SLASH_COMMENT,
    // 'x' is a character, but 'a without a second quote is a lifetime.
    String.raw`${DOUBLE}|'(?:\\.[^']*|[^'\\\n])'`,
    words(
      'as async await break const continue crate dyn else enum false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while None Some Ok Err',
    ),
  ),
  c: rule(
    SLASH_COMMENT,
    `${DOUBLE}|${SINGLE}`,
    words(
      'auto bool break case char class const constexpr continue default delete do double else enum extern false float for goto if include define inline int long namespace new nullptr NULL operator private protected public return short signed sizeof static struct switch template this throw true try typedef typename union unsigned using virtual void volatile while string',
    ),
  ),
  python: rule(
    String.raw`#[^\n]*`,
    String.raw`"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)|${DOUBLE}|${SINGLE}`,
    words(
      'False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda match nonlocal not or pass raise return self try while with yield',
    ),
  ),
  shell: rule(
    String.raw`(?<!\S)#[^\n]*`,
    String.raw`"(?:\\.|[^"\\])*"?|'[^']*'?`,
    words(
      'case do done echo elif else esac exit export fi for function if in local return set then until while sudo cd',
    ),
  ),
  sql: rule(
    String.raw`--[^\n]*|${BLOCK_COMMENT}`,
    "'(?:''|[^'])*'?",
    words(
      'add all alter and as asc begin between by cascade case check commit constraint create cross default delete desc distinct drop else end exists explain analyze false foreign from full function group having if in index inner insert into is join key left like limit not null offset on or order outer over partition primary references returning right rollback select set table then true union unique update using values view when where with',
    ),
    { anyCase: true },
  ),
  json: rule(NOTHING, DOUBLE, words('true false null')),
  css: rule(
    BLOCK_COMMENT,
    `${DOUBLE}|${SINGLE}`,
    words('important media supports keyframes import layer from to'),
  ),
  html: rule(String.raw`<!--[\s\S]*?(?:-->|$)`, `${DOUBLE}|${SINGLE}`, words(''), {
    tag: HTML_TAG,
    word: NOTHING,
    number: NOTHING,
  }),
} satisfies Record<string, Rule>;

/** What people write behind the fence. Close relatives share a rule. */
const NAMES: Record<keyof typeof RULES, string> = {
  js: 'js ts javascript typescript mjs cjs',
  jsx: 'jsx tsx',
  java: 'java kotlin kt scala cs csharp dart swift groovy php',
  go: 'go golang',
  rust: 'rust rs',
  c: 'c h cpp cc hpp c++ arduino ino',
  python: 'python py',
  shell:
    'sh bash shell zsh console dockerfile docker yaml yml toml makefile ruby rb ps1 powershell',
  sql: 'sql psql postgres postgresql mysql sqlite',
  json: 'json jsonc',
  css: 'css scss less',
  html: 'html xml svg vue svelte',
};

// A Map, not an object: "constructor" is a word someone may write behind the fence.
const RULE_OF = new Map(
  (Object.keys(NAMES) as (keyof typeof RULES)[]).flatMap((family) =>
    NAMES[family].split(' ').map((name) => [name, RULES[family]] as const),
  ),
);

export function highlight(language: string | null, code: string): CodePiece[] {
  const found = RULE_OF.get((language ?? '').toLowerCase());
  if (!found) return [{ kind: null, text: code }];

  const pieces: CodePiece[] = [];
  let plain = '';
  let last = 0;
  for (const match of code.matchAll(found.pattern)) {
    const [text] = match;
    plain += code.slice(last, match.index);
    last = match.index + text.length;
    const kind = kindOf(match.groups ?? {}, found, code[last]);
    if (kind === null) {
      plain += text;
      continue;
    }
    if (plain) pieces.push({ kind: null, text: plain });
    plain = '';
    pieces.push({ kind, text });
  }
  plain += code.slice(last);
  if (plain) pieces.push({ kind: null, text: plain });
  return pieces;
}

function kindOf(
  groups: Record<string, string | undefined>,
  { keywords, anyCase }: Rule,
  next: string | undefined,
): CodeKind | null {
  if (groups.comment !== undefined) return 'comment';
  if (groups.string !== undefined) return 'string';
  if (groups.number !== undefined) return 'number';
  if (groups.tag !== undefined) return 'keyword';
  const word = groups.word ?? '';
  if (keywords.has(anyCase ? word.toLowerCase() : word)) return 'keyword';
  return next === '(' ? 'name' : null;
}
