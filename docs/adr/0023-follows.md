# 0023. Follows: one-way, public lists, and cursors without user ids

- Status: Accepted
- Date: 2026-12-24

## Context

Phase 8 lets signed-in developers follow each other; Phase 9 builds the personalized feed on those
follows. The table, its rules and its exact counters exist since Phase 2 (ADR 0010). Open
questions: does the followed person have to agree, who may see the lists, how are they paged when
user ids never leave the API (Phase 4), and how does a viewer see live counts and "Follows you" on
a profile page cached for everyone (ADR 0014)?

## Decision

- **One-way follows, no approval.** Nobody can follow themselves (`follows_not_self`).
- **`PUT` and `DELETE /users/:username/follow`**, idempotent, the pattern of likes (ADR 0021): two
  autocommit statements, `201` when the follow was created, else `200`, answering the followed
  user's count. `PUT` on yourself is a `400`; `DELETE` on yourself is a `200`, because there is
  nothing to remove. 50 changes per user per 15 minutes.
- **Followers and following lists are public.** The browser fetches them; they aren't server-cached.
- **The list cursor is (follow time, username).** The username is unique, never changes and is
  already public. It only breaks ties between follows made in the same millisecond.
- **The viewer's state comes from `GET /users/me/follow-states`**, one request per page of users,
  laid over the cached page.
- **The cached profile uses the `frequent` lifetime** (refreshed once 60 s old) instead of `days`.
- **The button's label is the action** ("Follow" / "Unfollow" plus the person's name for screen
  readers), without `aria-pressed`: a changing label already carries the state.
- **Unfollowing on your own Following list keeps the row** until the next visit, with a Follow
  button to undo it.

## Consequences

- Following is one click, and a retry can't flip it. There is no way yet to refuse or remove a
  follower (blocking is out of scope).
- The cached HTML is the same for everyone. A signed-in viewer costs one extra request per profile
  or list page (0.370 ms median in the database for 50 usernames, docs/database.md).
- Signed-out visitors may see counts about a minute old. Each visited profile costs up to one API
  read per minute instead of one per day.
- The cursor is base64url, not encryption: whoever pages a list can read when the last follow of
  each page was made. The rows don't carry the time. Accepted, and documented in api.md.
- Ordering by username inside one millisecond needs a join before the sort. Postgres sorts only the
  tied rows (Incremental Sort), so a page after 5,000 followers costs the same as the first.
- A follow locks two user rows for one statement, always in id order (ADR 0010).

## Alternatives considered

- **Follow requests:** right for private profiles, but every profile here is public, so approval
  would protect nothing and add a pending state to every screen and query.
- **Lists only for their owner:** more private, but on a portfolio platform the network is part of
  the profile, and the counts are public anyway.
- **User ids inside an "opaque" cursor:** the index `(followee_id, created_at, follower_id)` would
  serve it without a sort, but base64 hides nothing: it would publish ids Phase 4 keeps private.
- **An encrypted cursor:** hides both the id and the time, but adds a key to manage and rotate, and
  cursors that break when it changes, to protect a tie-break the username already provides.
- **Counts in the cached profile only:** no extra request, but no "Follows you", no button state,
  and your own follow would seem to do nothing for a minute.
- **Keep `days` for the profile, or expire it on every follow:** `days` leaves signed-out visitors
  with day-old counts; expiring rewrites a popular profile's entry on every follow and would need a
  Server Action per click.
