# 0038. Theme and session known before the first paint

- Status: Accepted
- Date: 2026-12-27

## Context

Our pages are the same HTML for everyone, from a cache ([ADR 0014](0014-public-profile-rendering-and-caching.md)).
So the server knows neither which theme somebody chose nor whether they are signed in. When React finds out, the
page has long been painted: a white flash for people who chose dark, and a header whose buttons change place.

## Decision

**A small script in `<head>` runs before anything is painted** (`lib/start-script.ts`). It reads the theme from
`localStorage` and sets `data-theme` on `<html>`, and it reads the hint cookie `dc_has_session`
([ADR 0011](0011-refresh-token-rotation.md)) and sets `data-session="in"`.

**While the session is being asked for, the HTML contains both versions** of what differs: the header's buttons,
the start page's, the place of a form. CSS shows one of them (`signed-in:`). Once the answer is there, React
renders only the right one, and `lib/session.ts` keeps `data-session` true.

**What isn't known yet keeps its place.** A skeleton is as high as what replaces it, or one window high. Of two, only
the first shows: the second would jump up when that one goes. A time is as wide as its date until the browser turns it
into "5 min ago", and "Follow" as wide as the "Edit profile" that may replace it.

## Consequences

- Nothing jumps. `layout-shift.spec.ts` loads the pages slowly and fails if their sum of layout shifts reaches 0.05.
- The attribute is only a guess: somebody whose session has ended sees the header change once. It is never used to
  decide what somebody may see or do; the API does that.
- The script is inline, which our Content-Security-Policy allows already (`'unsafe-inline'`,
  [security.md](../security.md)). A stricter policy would need its hash.
- A form that changes its height needs a new height for its place too.

## Alternatives considered

- **Reading the cookies on the server:** correct from the first byte, but every page would be rendered for every
  visit, and a visitor would wait for a sleeping API again.
- **Waiting until everything is known:** an empty page for as long as the API takes to wake up.
- **Letting it jump,** as before: people tap the wrong thing, and Google counts it against the page.
