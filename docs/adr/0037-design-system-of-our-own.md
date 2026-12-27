# 0037. A design system of our own, without a component library

- Status: Accepted
- Date: 2026-12-27

## Context

Until Phase 13 every page was a narrow column in Tailwind's default sizes and colours. The project needed one
look for all pages, light and dark, that says what the platform is about: people and their work.

## Decision

**Work is drawn as branches.** The interface is black and white, and each person has one of seven colours,
computed from the username (`lib/hues.ts`), so nothing is stored. Posts, comments, a career and the start page are
lines in these colours. The rules are in [docs/design/README.md](../design/README.md), and a drawing of each page
beside it.

**Colours and text sizes are named once,** as CSS variables in `app/tokens.css`. A component says `text-muted` or
`bg-hue`, never a colour. A test computes the contrast of every pair in both themes.

**Dark mode is a second set of values,** chosen by the device or by `data-theme` on `<html>`
([ADR 0038](0038-theme-and-session-before-the-first-paint.md)).

**Fonts come from our own server:** Atkinson Hyperlegible Next and Mono, cut down to the Latin letters.

**The components are ours** (`components/ui`): buttons, fields, panels, the line. A panel is a button with
`aria-expanded` and ordinary links and buttons inside, not `role="menu"`.

## Consequences

- No new dependency, and only the code that is used.
- What a library brings, we have to get right ourselves: closing with Escape, giving the focus back, Safari not
  focusing a clicked button. That is why the panels have browser tests in three browsers, and axe looks at them.
- The fonts are 33 to 50 kB on a first visit that weren't there before
  ([measurements](../deployment.md#phase-14-release)).
- Until they arrive the text stands in Arial, or in its twins Liberation Sans and Arimo on Linux, stretched to the
  same width. A device with none of the three shows a font of its own first, and the page can jump once.
- Two people can have the same colour. It never says something alone: the name stands beside it.
- Text in other scripts than Latin uses the device's own font.

## Alternatives considered

- **shadcn/ui or Radix:** good, accessible parts, but made for menus and dialogs we mostly don't have, several
  dependencies to keep patched, and a look that many sites share.
- **Google Fonts:** another server that sees every visitor, and another address in the Content-Security-Policy.
- **CSS `light-dark()`:** shorter than two sets of values, but only from Safari 17.5. We support 16.4.
- **`font-display: optional`:** the page never moves for a font, but on a slow connection the whole first visit is in
  Arial.
