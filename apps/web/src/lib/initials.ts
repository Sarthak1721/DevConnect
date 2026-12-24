/** What an avatar shows when there is no photo: initials on a colour. */

const characters = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** The first character as a reader sees it: an emoji or "é" may be several code units. */
function firstCharacter(word: string): string {
  for (const { segment } of characters.segment(word)) return segment.toUpperCase();
  return '';
}

/** "Ada King Lovelace" → "AL", "Ada" → "A". */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/);
  const last = words.length > 1 ? (words.at(-1) ?? '') : '';
  return firstCharacter(words[0] ?? '') + firstCharacter(last);
}

export const INITIALS_TEXT_COLOR = '#ffffff';

/**
 * The colours carry their own background, so they look the same in the light and the dark theme.
 * Each has a contrast of at least 4.5:1 with the text (tested in initials.test.ts).
 */
export const INITIALS_COLORS = [
  '#b91c1c',
  '#b45309',
  '#15803d',
  '#0f766e',
  '#0369a1',
  '#4338ca',
  '#7e22ce',
  '#be185d',
] as const;

/** Always the same colour for the same username, on the server and in every browser. */
export function initialsColorOf(username: string): string {
  let hash = 0;
  for (const character of username) hash = (hash * 31 + (character.codePointAt(0) ?? 0)) >>> 0;
  return INITIALS_COLORS[hash % INITIALS_COLORS.length] ?? INITIALS_COLORS[0];
}
