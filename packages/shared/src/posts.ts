import { z } from 'zod';
import { isPossibleUuid } from './pagination';
import { authorSchema } from './people';
import { requiredText } from './text';

/**
 * Posts (Phase 6): what the composer and the API accept, and what the API returns. The database
 * repeats the content rules as CHECKs (migrations 0001 and 0006). The lists' cursor is in
 * pagination.ts.
 */

/** At most this many characters (code points, like Postgres's char_length). */
export const POST_MAX_LENGTH = 3000;

/**
 * The invisible characters that change the direction text is displayed in: embeddings and
 * overrides (U+202A–U+202E) and isolates (U+2066–U+2069). In code they can make a line display
 * differently from what it does ("Trojan Source", CVE-2021-42574), and posts are full of code.
 * The marks U+061C, U+200E and U+200F are allowed: right-to-left text needs them, and they can't
 * reorder a run of text on their own.
 */
const BIDI_CONTROLS = /[\u202A-\u202E\u2066-\u2069]/u;

export const BIDI_CONTROLS_MESSAGE = 'Remove invisible text-direction characters.';

/**
 * The bidi rule as a Zod check, shared by posts and comments (both hold code), so the two can't
 * drift apart. Use it as `.check(rejectBidiControls)`.
 */
export function rejectBidiControls(ctx: { value: string; issues: z.core.$ZodRawIssue[] }): void {
  if (BIDI_CONTROLS.test(ctx.value)) {
    ctx.issues.push({ code: 'custom', message: BIDI_CONTROLS_MESSAGE, input: ctx.value });
  }
}

/** A post's text: trimmed, \r\n turned into \n, 1–3,000 code points, no bidi controls. */
export const postContentSchema = requiredText(POST_MAX_LENGTH, { multiline: true }).check(
  rejectBidiControls,
);

// ---------------------------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------------------------

/** Body of POST /posts. */
export const postCreateSchema = z.strictObject({ content: postContentSchema });

export type PostCreate = z.output<typeof postCreateSchema>;

/**
 * Body of PATCH /posts/:id. expectedEditedAt is the editedAt the editor loaded (null if the post
 * had never been edited): the save only goes through if the post is still at that version
 * (docs/adr/0020).
 */
export const postUpdateSchema = z.strictObject({
  content: postContentSchema,
  expectedEditedAt: z.iso
    .datetime({ precision: 3, error: 'Reload the post and try again.' })
    .nullable(),
});

export type PostUpdate = z.output<typeof postUpdateSchema>;

// ---------------------------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------------------------

export const postSchema = z.object({
  id: z.string(),
  author: authorSchema,
  content: z.string(),
  /** ISO 8601 in UTC, with milliseconds. */
  createdAt: z.string(),
  /** When the content last changed, or null if it never did. */
  editedAt: z.string().nullable(),
  likeCount: z.number(),
  commentCount: z.number(),
});

export type Post = z.infer<typeof postSchema>;

/** One page of a post list, as the web app keeps it. */
export type PostPage = { posts: Post[]; nextCursor: string | null };
// ---------------------------------------------------------------------------------------------
// Ids
// ---------------------------------------------------------------------------------------------

/** True for what can be a post id (a lower-case UUID; see isPossibleUuid). */
export function isPossiblePostId(value: unknown): value is string {
  return isPossibleUuid(value);
}
