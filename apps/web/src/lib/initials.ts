/** What an avatar shows when there is no photo: initials. Their colour: lib/hues.ts. */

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
