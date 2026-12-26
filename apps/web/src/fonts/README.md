# Fonts

Atkinson Hyperlegible Next and Atkinson Hyperlegible Mono, by the Atkinson Hyperlegible Next Project Authors
and the Atkinson Hyperlegible Mono Project Authors, under the SIL Open Font License 1.1 (`OFL-next.txt`,
`OFL-mono.txt`).

| File                                         | For                                                                                    |
| -------------------------------------------- | -------------------------------------------------------------------------------------- |
| `next-latin.woff2`, `next-latin-ext.woff2`   | the website, one file for all weights (`src/app/fonts.ts`)                             |
| `mono-latin.woff2`                           | code on the website                                                                    |
| `share-latin-*.ttf`, `share-latin-ext-*.ttf` | the pictures for links: Next's picture library reads no WOFF2, and one weight per file |

The WOFF2 files are those of the npm packages `@fontsource-variable/atkinson-hyperlegible-next` and `-mono`
6.0.0, unchanged. The TTF files are made from the package's variable fonts with fonttools 4: `instancer` for
weight 400 and 800, then saved without WOFF2 compression. The licence allows both: the fonts have no
reserved name.
