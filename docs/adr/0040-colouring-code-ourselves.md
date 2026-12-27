# 0040. Colouring code ourselves

- Status: Accepted
- Date: 2026-12-27

## Context

Code in posts ([ADR 0019](0019-post-content-format-and-rendering.md)) had one colour. Posts are rendered on the
server and again in the browser: in the feed, a search, or the preview while somebody writes. So whatever colours
code has to be in the browser too.

## Decision

**About 170 lines of our own** (`lib/highlight.ts`). One regular expression per family of languages reads the text
once, from left to right, and cuts it into pieces: comment, string, number, keyword, called function, or nothing.
`post-content.tsx` makes one `<span>` of each coloured piece.

**The text never changes.** The pieces, joined, are the text again, and a test checks that. React escapes them, so
code can't become HTML.

**Roughly right is enough.** Code in a language we don't know, or without one, keeps one colour.

## Consequences

- No dependency, and little to load. The reviewer measured about 2 kB, compressed.
- It gets things wrong that a real grammar gets right, a regular expression in JavaScript for example. Then a word
  has the wrong colour, and nothing worse.
- A pattern must not become slow on hostile text. The reviewer's slowest text of 3,000 characters took 0.4 ms. A
  new language needs that test again.

## Alternatives considered

- **Shiki:** the colours of an editor, but its grammars and its engine are far heavier than the rest of a post.
- **highlight.js:** smaller, but still a dependency for the browser, and it returns HTML as text, which we would
  have to trust or clean.
- **Colouring only on the server:** the feed, the search and the preview are made in the browser.
