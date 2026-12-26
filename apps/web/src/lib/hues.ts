/**
 * The seven colours of the design (docs/design/README.md). app/globals.css has their values, one set for
 * each theme. An element with data-hue="blue" gives everything inside it --hue, and --on-hue for text on it
 * (the classes bg-hue, border-hue, text-on-hue).
 */
export const HUES = ['blue', 'coral', 'green', 'violet', 'amber', 'teal', 'pink'] as const;

export type Hue = (typeof HUES)[number];

/** Everyone has a colour. The same username always gets the same one, on the server and in every browser. */
export function hueOf(username: string): Hue {
  let hash = 0;
  for (const character of username) hash = (hash * 31 + (character.codePointAt(0) ?? 0)) >>> 0;
  return HUES[hash % HUES.length] ?? HUES[0];
}
