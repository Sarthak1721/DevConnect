# 0014. Public profiles: server-rendered, remote-cached, refreshed on save

- Status: Accepted
- Date: 2026-12-18

## Context

`/u/<username>` is the first page whose content depends on the database, and the one most likely
to be opened by someone who has never visited DevConnect (a recruiter following a link). It should
be fast, indexable and readable without JavaScript. Two constraints shape it:

- The API runs on Render's free plan, which sleeps after 15 idle minutes and took 23.81 s to wake
  (docs/deployment.md). A page that waits for the API on every visit makes the first visitor after
  a quiet spell wait as long.
- The owner must see their own change right after saving. A cache that shows them yesterday's
  headline looks like a bug.

Next.js 16 with Cache Components (`cacheComponents: true`) offers several ways to cache, and its
status-code behaviour while streaming matters for an unknown username.

## Decision

- **Server-rendered page, remote-cached data.** The page awaits nothing itself: its frame is a
  static shell, and the profile streams in behind `<Suspense>`. The data comes from one function
  marked `'use cache: remote'` (`apps/web/src/lib/server/public-profile.ts`): on Vercel that is the
  Runtime Cache, shared by every instance of the region.
- **Tag per profile, refreshed on save.** The entry is tagged `profile:<username>`. After a
  successful save the editor calls a Server Action that asks the API whose access token it holds
  (`GET /auth/me`) and calls `updateTag` for that user only.
- **Long lifetime as a safety net.** `cacheLife('days')` (stale after 5 minutes, refreshed in the
  background after a day, dropped after a week unused). Within that window a stale entry is served
  at once while a fresh one renders, so visitors don't wait for Render to wake. Unknown names get
  `cacheLife('minutes')` so a newly registered name appears within minutes. Failures throw and are
  never cached.
- **The name is the key.** It is lower-cased and checked (`isPossibleUsername`) before the cached
  function, so `/u/ADA` and `/u/ada` share one entry and junk never reaches the cache or the API.
- **Accept `200` once streaming has started.** An unknown name renders the not-found UI with
  `200` + `noindex`; a capitalised URL redirects with a meta refresh, not a `308`. The page also
  sets `alternates.canonical` to the lower-case address.
- **Functions in `sin1`**, next to Render and Neon (`apps/web/vercel.json`).

Measured on `next start` (2026-12-18, local API and database): after a PATCH without the Server
Action, the page still showed the old headline; after the action, the first reload showed the new
one. Malformed tokens returned `false` and flushed nothing.

## Consequences

- Visitors are served from the cache even while the API sleeps, as long as the entry exists. The
  first visit to a profile after a deploy (new build id, empty cache) still waits for the API.
- Saves through the web app are visible at once. A change made some other way (a direct API call,
  a later admin tool) shows within a day at most.
- Cache usage counts against Vercel Hobby's Runtime Cache allowance (1M reads, 200K writes a
  month). If it runs out, the cache pauses; assumed to behave as misses, to be confirmed.
- Status codes aren't what a crawler-oriented design would choose. Search engines rely on
  `noindex` and the canonical link instead.
- The owner's "Edit profile" link is decided in the browser from the session, so the cached HTML
  is the same for everyone and holds no private data.

## Alternatives considered

- **Plain `'use cache'` (in-memory).** Each function instance keeps its own copy, lost when the
  instance stops; on a serverless platform that is most of the time, so most visits would miss.
- **The `fetch` cache (`next: { revalidate, tags }`).** The older mechanism. With Cache Components
  the Next.js guides build caching around the `use cache` directives, and a cached function stores
  the parsed, validated result rather than one raw response.
- **Client-side rendering** (fetch the profile in the browser). No HTML for crawlers or link
  previews, a spinner for every visitor, and the cold start lands on the visitor anyway.
- **Time-based only (no `updateTag`).** A short lifetime still shows the owner stale data on the
  first reload and calls the API far more often; a long one makes the owner wait hours.
- **A `proxy.ts` for real `404`/`308`.** It would run before every `/u/*` request and need its own
  lookup (or a duplicate of the format check) to decide. Not worth it while noindex and canonical
  carry the meaning; revisit if search console reports problems.
- **`revalidateTag` instead of `updateTag`.** It marks the entry stale and serves the old one once
  more; `updateTag` (only in Server Actions) expires it at once, which is what read-your-own-writes
  needs.
