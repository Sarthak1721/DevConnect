# 0022. Comments: one level of replies, deleted with their replies, never edited

- Status: Accepted
- Date: 2026-12-23

## Context

Phase 7 lets signed-in developers comment on posts and reply to comments; anyone can read them.
The schema (migration 0001, 0002) already limits replies to one level. Open questions: in what
order are comments and replies shown, who may delete a comment, what happens to its replies, can
a comment be edited, and how does a page show how many replies a comment has?

## Decision

- **One level of replies.** A reply's parent must be a top-level comment of the same post: a
  composite foreign key `(parent_id, post_id)` and a `BEFORE INSERT` trigger enforce it; the API
  answers 404 for a parent that isn't on this post and 400 (`parentId`) for a reply to a reply. The
  Reply button is only on top-level comments.
- **Top-level comments newest first; replies oldest first.** The newest discussion is what a reader
  of a post wants first; within a thread a conversation reads top to bottom. Both lists use keyset
  pagination on `(created_at, id)`, as the post lists do.
- **Deleted by its author or by the post's author.** One `DELETE … USING posts` statement holds the
  rule. The delete removes the comment and its replies (`ON DELETE CASCADE`); the counter trigger
  lowers `comment_count` by all of them. The confirmation says how many replies go too.
- **No editing.** Delete and write it again (decided in Phase 2, see migration 0002).
- **`replyCount` is counted per page** with a subquery on `comments_parent_created_idx`, not stored.
- Content follows the post format (text, code blocks, inline code), 1–1,000 code points, with the
  same character rules in the API and the database (migration 0007).

## Consequences

- No counter column and no trigger for replies: nothing can drift. The cost grows with a thread's
  size: the page holding a 2,000-reply comment took 0.792 ms against 0.459 ms for an ordinary page
  (median of 5, large seed, docs/database.md). Fine until threads reach tens of thousands.
- A post's author can clear unwanted comments on their own post without a moderation system; a
  deleted comment takes the conversation under it with it, which may surprise the people who
  replied.
- Without editing, a typo means delete and repost, which loses the replies. Accepted for now; an
  edit with a marker, like posts (ADR 0020), can be added later without a schema change to the
  rest.

## Alternatives considered

- **Unlimited nesting:** natural for long debates, but needs recursive queries, indentation that
  breaks on phones, and a harder accessibility story. One level covers question-and-answer.
- **Everything oldest first (or newest first):** one rule, but oldest first buries new comments on a
  busy post behind pages of old ones, and newest first makes replies read backwards.
- **A "[deleted]" placeholder that keeps the replies:** keeps conversations whole, but leaves a row
  with no content that the schema's checks would have to allow, and a deleted author's words stay
  quoted in the replies anyway. Deleting the thread is simpler and honest about what is gone.
- **Only the comment's author may delete:** simplest, but leaves a post's author no way to remove
  abuse from under their own post until real moderation arrives.
- **Editing with an "edited" marker:** useful, but needs a version precondition like posts and was
  decided against in Phase 2 to keep the first version small.
- **A `reply_count` counter column:** one read instead of a count, but a second counter to keep
  exact under concurrency, for a number that costs well under a millisecond to count per page.
