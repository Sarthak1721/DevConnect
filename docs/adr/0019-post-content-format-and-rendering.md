# 0019. Post content: plain text with code, parsed by our own small parser

- Status: Accepted
- Date: 2026-12-21

## Context

Posts are where developers show what they are building, so they need code: fenced blocks for a
snippet and `inline code` for a name. Everything else (bold, links, headings, tables, images) can
wait. A post is shown to everyone, on pages served from a shared cache (ADR 0014), so whatever the
format is, rendering it must never turn a post into HTML or script that runs in a reader's browser.

Two kinds of invisible character are also a risk in posts that are mostly code:

- control characters (other than tab and newline), which can't be seen and break copy and paste;
- the bidirectional embedding, override and isolate characters U+202A–U+202E and U+2066–U+2069.
  They make code display in a different order from the one it runs in ("Trojan Source",
  CVE-2021-42574), so a pasted snippet can look harmless and be something else.

## Decision

- **The format:** plain text, at most 3,000 code points (an emoji counts as one). A line that is
  exactly ` ``` ` plus an optional language tag of 1–20 characters `[A-Za-z0-9_+#.-]` opens a
  code block; a line that is exactly ` ``` ` closes it (both after trimming). An unclosed
  block runs to the end of the post. Outside blocks, a pair of backticks on one line makes inline
  code; a lone backtick, an empty pair, or a pair across lines stays as written. Line breaks are
  kept. Nothing else is markup.
- **Our own parser** (`apps/web/src/lib/post-content.ts`, about 100 lines, 15 tests) turns the text
  into blocks, and a React component renders them as elements: text in `<p>`, inline code in
  `<code>`, a block as `<figure>` with a `<figcaption>` (the language, or a visually hidden "Code")
  and a keyboard-scrollable `<pre>`. React escapes every text it renders, so `<script>` comes out
  as `&lt;script&gt;`, inside code too (a render test checks all three places).
- **`dangerouslySetInnerHTML` is banned** in the web app by the lint rule `react/no-danger` (error),
  so no later change can bypass the escaping quietly.
- **Invisible characters are refused, not shown.** The shared schema refuses the bidi controls with
  "Remove invisible text-direction characters." (control characters are already refused for all
  multi-line text). Migration 0006 adds the same rule as a `CHECK`, so no other writer can store
  them. Right-to-left marks (U+061C, U+200E, U+200F) stay allowed: real right-to-left text needs
  them, and they can't reorder code. Escapes written as text (`\u202E` typed as six characters)
  are just text and are accepted.
- **Stored as written.** The database keeps the source text; the parser runs at render time.

## Consequences

- No dependency, nothing to sanitize, and the whole format fits in one test file. The same
  component renders the composer's Preview, so what the author sees is what gets published.
- Only code formatting. Links stay plain text (they can't be clicked): a deliberate gap until a
  later phase decides on link previews and `rel` rules.
- Changing the format later is safe in one direction only: adding markup could change how existing
  posts look, so a new rule must not give meaning to text that already exists in posts (or must be
  opt-in).
- Pasting code that legitimately contains a bidi control (rare: a test file for that very attack)
  fails with a clear message; the author can write it as an escape.

**Added in Phase 14 (2026-12-27).** Three straight quotes (`'''`) make a code block too, because people type them:
both real posts on production did. That gives a meaning to text that existed already, which this record warned about.
So the rule is narrow: a `'''` line opens a block only if a line that is only `'''` follows later, and otherwise it
stays text. Inside ``` a `'''` line is code, and the other way round. Blocks are coloured now
([ADR 0040](0040-colouring-code-ourselves.md)) and have a "Copy" button.

## Alternatives considered

- **Markdown with a library and an HTML sanitizer** (e.g. a Markdown renderer plus DOMPurify): far
  more formatting, but two new dependencies, raw HTML to sanitize on every render, and a much larger
  surface for mistakes (link schemes, images loading third-party URLs, sanitizer bypasses). More
  features than this phase needs, against "depth over features".
- **Markdown rendered to React elements without HTML** (a library such as react-markdown): no
  `innerHTML`, but still a dependency tree for features we don't want yet, and its notion of a
  fence (spaces, `~~~`, indented code) is looser than the one documented here.
- **Plain text only:** the safest, but a developer platform without readable code isn't useful.
- **Showing invisible characters visibly** (as GitHub does with a warning): kinder for that rare
  test file, but needs a rendering rule per character and a warning UI everywhere a post appears.
  Refusing is simpler and can be relaxed later; the reverse can't.
