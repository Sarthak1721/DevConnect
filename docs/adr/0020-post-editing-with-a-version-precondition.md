# 0020. Editing posts: any time, marked "edited", protected by a version precondition

- Status: Accepted
- Date: 2026-12-21

## Context

Authors fix typos and wrong code, so posts must be editable. Two questions follow. Can a post be
edited forever? And what happens when the same post is saved from two places: two tabs, or a phone
and a laptop, where the second save was written against an older version? With "last write wins",
the second save silently throws away the first edit.

## Decision

- **Edit any time; deleting is always possible.** An edited post shows "edited" with the time of
  the last edit (`edited_at`), so readers can tell. No edit history is kept.
- **`edited_at` is the version.** `PATCH /posts/:id` takes `{ content, expectedEditedAt }`: the
  `editedAt` the editor loaded (`null` for a post never edited). The update runs only if the post
  is the caller's and `edited_at IS NOT DISTINCT FROM $expected` (it treats two NULLs as equal).
  Otherwise the API answers `409 EDIT_CONFLICT`, and the editor offers **Reload post**, keeping the
  draft until the author chooses.
- **The version always grows:** `edited_at = greatest(now(), edited_at + interval '1 millisecond')`.
  Two edits in the same millisecond, or a clock that steps back, still give a new value. GREATEST
  ignores NULLs, so the first edit gets `now()`.
- **A save that changes nothing keeps `edited_at`** (no "edited" marker for pressing Save); it still
  sets `updated_at`, which records every write.
- **404, not 403,** for someone else's post: the answer doesn't confirm that a post exists. A second
  query (`select 1 … where id and author_id`) tells a conflict from a missing post after the update
  found no row; a delete in between correctly ends as a 404.

## Consequences

- A lost update is impossible: the precondition is in the same statement as the write. The cost is
  one indexed lookup more, and only when the update doesn't match.
- The precondition needs no new column and no migration: `edited_at` already existed and only
  edits change it. The like and comment counter triggers (ADR 0010) rewrite the post row but never
  touch `edited_at`, so a like doesn't cause a false conflict, which a generic version counter
  bumped on every row update would.
- A stale tab that saves the very same text still gets a 409 (the precondition is checked first).
  Simpler to explain than a special case, and the reload is one click.
- Because posts can change at any time, a quote or a reply (later phases) can't rely on the text
  staying the same. The "edited" marker is the honest signal; history can be added later if needed.

## Alternatives considered

- **Last write wins:** simplest, but silently loses an edit, which is exactly the bug this guards
  against.
- **An edit window** (e.g. 15 minutes, as some chat apps do): protects quotes from later edits,
  but blocks the common case of fixing code days later. It doesn't solve the two-tab problem either.
- **A version column** (an integer incremented on every update): the textbook choice, but needs a
  migration, and the counter triggers' row updates would have to leave it alone or every like
  would conflict with an open editor.
- **HTTP `If-Match` with an ETag and `412 Precondition Failed`:** standard HTTP, but every other
  endpoint carries its data in the JSON body; a header-based precondition, plus an `ETag` on
  responses that are cached nowhere, would be the odd one out. The body field does the same job.
- **Returning the current post with the 409:** saves one request, but the conflict body would then
  be a second success shape to validate; the client fetches it with the existing `GET` instead.
