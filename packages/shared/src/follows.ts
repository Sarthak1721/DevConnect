import { z } from 'zod';
import { isPossibleUsername } from './auth';
import { decodeCursorParts, encodeCursorParts, keysetQuerySchema } from './pagination';

/**
 * Follows (Phase 8, docs/adr/0023): one-way, no approval. Users are public by username only, so
 * nothing here carries a user id, the list cursors included.
 */

/** The answer of PUT and DELETE /users/:username/follow; the count is the followed user's. */
export const followResultSchema = z.object({ following: z.boolean(), followerCount: z.number() });

export type FollowResult = z.infer<typeof followResultSchema>;

// ---------------------------------------------------------------------------------------------
// Follow states: the viewer's own view of a page of users
// ---------------------------------------------------------------------------------------------

/** The most usernames one request may name: one page of the longest list. */
export const FOLLOW_STATES_MAX_USERNAMES = 50;

const USERNAMES_MESSAGE = `List 1 to ${FOLLOW_STATES_MAX_USERNAMES} different usernames, separated by commas.`;

/**
 * Query string of GET /users/me/follow-states: usernames=<u>,<u>,… The same rule as post-states'
 * ids: one string, lower case only (the web app sends nothing else), no duplicates.
 */
export const followStatesQuerySchema = z.object({
  usernames: z.string({ error: USERNAMES_MESSAGE }).transform((value, ctx) => {
    const usernames = value.split(',');
    const valid =
      usernames.length <= FOLLOW_STATES_MAX_USERNAMES &&
      usernames.every(isPossibleUsername) &&
      new Set(usernames).size === usernames.length;
    if (!valid) {
      ctx.issues.push({ code: 'custom', message: USERNAMES_MESSAGE, input: value });
      return z.NEVER;
    }
    return usernames;
  }),
});

export type FollowStatesQuery = z.output<typeof followStatesQuerySchema>;

/** One user as this viewer sees them: live counts, and who follows whom. */
export const followStateSchema = z.object({
  username: z.string(),
  /** The viewer follows this user. */
  following: z.boolean(),
  /** This user follows the viewer. */
  followsMe: z.boolean(),
  followerCount: z.number(),
  followingCount: z.number(),
  postCount: z.number(),
});

export type FollowState = z.infer<typeof followStateSchema>;

// ---------------------------------------------------------------------------------------------
// Followers and following lists
// ---------------------------------------------------------------------------------------------

/** One row of a followers or following list. */
export const followUserSchema = z.object({
  username: z.string(),
  name: z.string(),
  headline: z.string().nullable(),
  /** null until avatars arrive (Phase 10). */
  avatarUrl: z.string().nullable(),
});

export type FollowUser = z.infer<typeof followUserSchema>;

export type FollowUserPage = { users: FollowUser[]; nextCursor: string | null };

/**
 * The last row of a page: when that follow was made, and the listed user's username. The username
 * (unique, and it never changes) breaks ties where other lists use an id, because user ids never
 * leave the API. base64 isn't encryption: a client can read the follow time (docs/api.md).
 */
export type FollowCursor = { createdAt: string; username: string };

export function encodeFollowCursor(cursor: FollowCursor): string {
  return encodeCursorParts(cursor.createdAt, cursor.username);
}

/** A uuid is never accepted here: at 36 characters it is longer than any username. */
export function decodeFollowCursor(value: string): FollowCursor | null {
  const parts = decodeCursorParts(value, isPossibleUsername);
  return parts && { createdAt: parts.createdAt, username: parts.key };
}

export const followListQuerySchema = keysetQuerySchema(decodeFollowCursor);

export type FollowListQuery = z.output<typeof followListQuerySchema>;
