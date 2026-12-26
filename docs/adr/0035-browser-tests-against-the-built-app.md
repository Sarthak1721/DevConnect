# 0035. Browser tests: the built app, behind a stand-in for Vercel

- Status: Accepted
- Date: 2026-12-26

## Context

Until Phase 13 no test opened a page. The API was well covered, but 106 of the web app's 145 files never ran in
a test, and what only a browser shows was checked by hand after each release: cookies, the security policy,
focus, the browser's own cache, several tabs at once.

Much of it exists only in production's setup. The session cookie needs HTTPS. The API believes a visitor's
address only from a request that carries the proxy secret (ADR 0032). Pages come from a cache that `next dev`
doesn't have.

## Decision

**Playwright tests in Chrome, Firefox and WebKit**, Safari's engine, against what `pnpm build` made.

**A stand-in for Vercel** (`apps/e2e/servers/fake-vercel.ts`) takes the browser's requests over HTTPS on
`localhost:3443` and passes them on as Vercel does: `/api/*` to the API with the proxy secret and the visitor's
address, everything else to Next.js. It makes a certificate for itself at every start. The tests choose the
address, so every person in them has their own limits.

**Real PostgreSQL and Redis, fake neighbours.** GitHub, Cloudinary and Pwned Passwords are the fakes of the
integration tests. A request that leaves the machine fails the test.

**Every test makes its own people** through the real API, so all of them run at the same time, in any order,
and nobody cleans up.

**One safety net under every page** fails a test for a violated policy, an uncaught error, a red line in the
console or a request to the outside, whatever the test is about.

**axe checks every page**, light and dark, wide and narrow, in Chrome: the rules look at the same document in
every browser.

## Consequences

- A change to a flow people see needs a browser test, and `pnpm test:e2e` before it is done.
- CI has a second job, next to the first one and required like it.
- The tests found a real mistake at once: a click on a form's button was lost when leaving a field showed its
  mistake and moved the button away (`apps/web/src/lib/keep-field-focus.ts`).
- The stand-in is our idea of Vercel. Where Vercel does something else, only production shows it, so the checks
  after a release stay.
- WebKit on Windows and Linux is Safari's engine, not Safari: an iPhone's keyboard, its private relay and its
  gestures aren't tested.

## Alternatives considered

- **Component tests in jsdom:** quick, but jsdom has no layout, no cookies over HTTPS, no security policy and
  no Server Components. The lost click can't happen there.
- **Against `next dev`:** no build to wait for, but other caching, other scripts and a looser security policy than
  production's.
- **Against Vercel's previews:** the real proxy, but the previews have no API of their own, and a test would
  depend on three free plans being awake.
- **Plain HTTP with weaker cookies in tests:** then the tests would check cookies that nobody gets.
- **A package that makes certificates:** a certificate for one name is under 50 lines of our own
  (`apps/e2e/servers/certificate.ts`), and no dependency that handles keys.
