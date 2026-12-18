# 0015. TanStack Query for private, per-user data in the browser

- Status: Accepted
- Date: 2026-12-18

## Context

The profile editor (`/settings/profile`) loads the signed-in user's profile in the browser: the
access token lives only in memory there ([ADR 0006](0006-auth-tokens-and-api-proxy.md)), so the
server can't render it. Six sections read the same profile and save parts of it; skill autocomplete
fires a request per pause in typing and must drop answers to queries that are no longer current.
Later phases (feed, notifications, settings) need the same things: caching, deduplication,
cancellation, mutation state, and a guarantee that one user's data never shows for another.

## Decision

- Use `@tanstack/react-query` (5.108.7; 5.108.8 was under the 24-hour minimum age at install, ADR
  0008), with no devtools.
- One browser `QueryClient` (`apps/web/src/lib/query-client.ts`), provided only under
  `/settings`. Query keys for private data start with `['me', userId]`.
- The client subscribes to the session store and **clears the whole cache when the signed-in user
  changes** (sign-out, another account). The editor is also keyed by user id, so its forms remount.
- `apiFetch` takes the `signal` TanStack Query passes, so a superseded autocomplete request is
  aborted rather than ignored.
- Public pages don't use it: they are rendered and cached on the server
  ([ADR 0014](0014-public-profile-rendering-and-caching.md)).

## Consequences

- One request when several sections ask for the profile; saves update the cache with the API's
  answer, so every section sees the stored values.
- A second dependency layer to learn and keep up to date (two packages, react-query and
  query-core).
- Clearing on user change was checked in the browser (2026-12-18): signing out and in as another
  seeded user, without a page reload, showed only the second user's data.

## Alternatives considered

- **SWR.** Smaller and simpler, but mutations and their state are less complete, and cancellation
  of superseded requests is weaker; we would rebuild parts of what TanStack Query has.
- **`useEffect` + `useState`.** No dependency, but races (a slow old answer overwriting a new one),
  deduplication and cancellation would be written by hand in every component, which is where such
  bugs live.
- **Server Components with the token in a cookie.** Would change the auth design of ADR 0006 for
  one page.
