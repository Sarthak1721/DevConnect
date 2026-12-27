import localFont from 'next/font/local';

/**
 * Atkinson Hyperlegible Next and Mono (docs/design/README.md), from our own server: nobody's visit is told
 * to Google. The files hold the letters of Western European languages; src/fonts/README.md says how they
 * were made.
 */
export const latin = localFont({
  src: '../fonts/next-latin.woff2',
  weight: '200 800',
  variable: '--font-next-latin',
  display: 'swap',
  // Until it arrives the text stands in Arial or a twin of it. That rule is ours (globals.css), because the
  // one of Next.js names Arial alone, and Linux has none.
  adjustFontFallback: false,
});

/**
 * The letters of Poland, Czechia, Turkey and their neighbours, and the rupee sign. The browser loads this file only
 * for a page that has one of them. It stands first in the list (tokens.css), so its range must leave out
 * every character of the main file, the space above all.
 */
export const latinExt = localFont({
  src: '../fonts/next-latin-ext.woff2',
  weight: '200 800',
  variable: '--font-next-ext',
  display: 'swap',
  preload: false,
  adjustFontFallback: false,
  declarations: [
    {
      prop: 'unicode-range',
      value:
        'U+0100-0130, U+0132-0151, U+0154-017E, U+0192, U+0218-021B, U+1E80-1E85, U+1E9E, U+1EF2-1EF3, U+20B9',
    },
  ],
});

/** For code. Not preloaded: most pages have none on their first screen. */
export const mono = localFont({
  src: '../fonts/mono-latin.woff2',
  weight: '200 800',
  variable: '--font-mono-latin',
  display: 'swap',
  preload: false,
  adjustFontFallback: false,
});
