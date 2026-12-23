# 0021. Likes: idempotent PUT and DELETE, live counts for the viewer over cached pages

- Status: Accepted
- Date: 2026-12-23

## Context

Phase 7 lets signed-in developers like posts. Two questions follow. What does the API look like, so
that a retried request (a lost response, a flaky phone connection) can't flip a like? And how does
a viewer see their own likes and fresh counts, when post pages are served from a shared cache
(ADR 0014) that is the same HTML for everyone?

## Decision

- **`PUT /posts/:id/like` likes, `DELETE /posts/:id/like` unlikes.** Both are idempotent: the
  answer is the state after the request (`{ liked, likeCount }`), `201` when the PUT created the
  like and `200` otherwise. The insert is `ON CONFLICT DO NOTHING RETURNING`; the count is read in
  a second autocommit statement, after the statement-level counter trigger (ADR 0010) has run, so
  the post row's lock is held for one statement only.
- **The viewer's state comes from its own endpoint.** `GET /users/me/post-states?ids=…` answers,
  for up to 50 posts, whether the caller liked each and the live counts. The browser asks once per
  loaded page of posts and shows the answer over the cached page; signed-out visitors see the
  cached counts.
- **A like refreshes no cache.** Cached pages that show counts use a named lifetime, `frequent`:
  refreshed in the background once 60 s old, served stale up to 5 minutes, kept a week.
- **One mutation queue per post in the browser** (TanStack Query `scope: like:<postId>`): a fast
  double click sends PUT then DELETE in order, and the button ends where the last click left it.
  The optimistic value is held only while requests are pending; then the post-state cache, updated
  with the API's answers, is the one source of truth.

## Consequences

- A retry can never undo the user's intent, and the client needs no "toggle" logic on the server.
- The cached HTML stays identical for everyone, so it remains cacheable at the edge; one extra
  request per page of posts for signed-in viewers (measured: 0.771 ms median in the database for
  50 ids on the large seed, docs/database.md).
- Signed-out visitors may see counts up to about a minute old. Acceptable for a like count.
- The like on a busy post waits for the post row's lock: 50 simultaneous likes of one post took a
  median of 102 ms each in the API, against 50 ms spread over 50 posts (`pnpm bench:likes`,
  locally). Exact counts are worth it at this scale; Phase 9 revisits if needed.

## Alternatives considered

- **`POST /posts/:id/like` as a toggle:** one endpoint, but not idempotent: a retried request after
  a lost response flips the like back.
- **Counts and "liked by me" in the cached pages:** "liked by me" differs per viewer, so the page
  could no longer be shared; caching per viewer would multiply cache entries and writes by the
  number of users.
- **Expire the cached pages on every like (`updateTag`):** fresh counts for everyone, but every like
  would rewrite the post page and every list that shows it, using the Runtime Cache's write
  allowance on the most frequent action, and a busy post would never stay cached.
- **Keep `'days'` for post pages:** cheapest, but counts that change through other people's actions
  would be days old for signed-out visitors. The background refresh after 60 s keeps them close at
  the cost of one API read per minute per visited page.
- **Read the new count in the same statement (a data-modifying CTE):** the statement-level trigger
  runs after the statement, so the CTE would see the old count.
