import { z } from 'zod';
import { isPossibleUuid } from './pagination';
import { authorSchema } from './people';
import { rejectBidiControls } from './posts';
import { requiredText } from './text';

/**
 * Comments (Phase 7, docs/adr/0022): what the composer and the API accept, and what the API
 * returns. A comment uses the post format (text, ``` code blocks, `inline code`), with the same
 * rules except the length; the database repeats them as CHECKs (migrations 0001 and 0007).
 * Comments can't be edited (decided in Phase 2): delete one and write it again.
 */

/** At most this many characters (code points, like Postgres's char_length). */
export const COMMENT_MAX_LENGTH = 1000;

/** A comment's text: trimmed, \r\n turned into \n, 1–1,000 code points, no bidi controls. */
export const commentContentSchema = requiredText(COMMENT_MAX_LENGTH, { multiline: true }).check(
  rejectBidiControls,
);

/** True for what can be a comment id (a lower-case UUID; see isPossibleUuid). */
export function isPossibleCommentId(value: unknown): value is string {
  return isPossibleUuid(value);
}

export const PARENT_ID_MESSAGE = 'Reply to a comment of this post.';

/**
 * Body of POST /posts/:id/comments. Without parentId it's a top-level comment; with one, a reply
 * to that (top-level) comment of the same post.
 */
export const commentCreateSchema = z.strictObject({
  content: commentContentSchema,
  parentId: z
    .string({ error: PARENT_ID_MESSAGE })
    .refine(isPossibleCommentId, { error: PARENT_ID_MESSAGE })
    .optional(),
});

export type CommentCreate = z.output<typeof commentCreateSchema>;

export const commentSchema = z.object({
  id: z.string(),
  postId: z.string(),
  /** The top-level comment this replies to, or null for a top-level comment. */
  parentId: z.string().nullable(),
  author: authorSchema,
  content: z.string(),
  /** ISO 8601 in UTC, with milliseconds. */
  createdAt: z.string(),
  /** A top-level comment's number of replies; 0 for a reply. */
  replyCount: z.number(),
});

export type Comment = z.infer<typeof commentSchema>;

/** One page of comments (or replies), as the web app keeps it. */
export type CommentPage = { comments: Comment[]; nextCursor: string | null };
