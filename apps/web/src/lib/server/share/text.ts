/**
 * Text for the share pictures. A character that our font files don't have would make the picture library
 * ask Google Fonts, or a public server with emoji, in the middle of drawing: a request we don't want, and
 * no picture at all when it fails. So only characters that we have are ever drawn.
 */

/** Everything in src/fonts/share-*.ttf except combining accents, which NFC has already joined. */
const DRAWABLE =
  /[ -~\u00A0-\u00AC\u00AE-\u00B4\u00B6-\u0107\u010A-\u0113\u0116-\u011B\u011E-\u0123\u0126\u0127\u012A\u012B\u012E-\u0133\u0136\u0137\u0139-\u013E\u0141-\u0148\u0150-\u0155\u0158-\u015B\u015E-\u0165\u016A\u016B\u016E-\u017E\u0218-\u021B\u1E80-\u1E85\u1E9E\u1EF2\u1EF3\u2009\u2013\u2014\u2018-\u201A\u201C-\u201E\u2022\u2026\u2039\u203A\u20AC\u20B9\u2122\u2212]/;

/** Signs that change what a sentence says when they're missing ("200 ms → 20 ms"). */
const WRITTEN_OUT: Record<string, string> = {
  '→': '->',
  '←': '<-',
  '≤': '<=',
  '≥': '>=',
  '≠': '!=',
};

/**
 * The text as the picture can show it, or null if it can't: with a letter or digit of another script
 * there would only be half a name. Emoji and other signs are left out.
 */
export function drawable(text: string): string | null {
  let shown = '';
  for (const character of text.normalize('NFC')) {
    if (DRAWABLE.test(character)) shown += character;
    else if (/\s/u.test(character)) shown += ' ';
    else if (/[\p{L}\p{N}]/u.test(character)) return null;
    else shown += WRITTEN_OUT[character] ?? '';
  }
  return shown.replaceAll(/\s+/gu, ' ').trim() || null;
}
