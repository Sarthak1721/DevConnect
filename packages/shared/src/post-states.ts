import { z } from 'zod';
import { isPossibleUuid } from './pagination';

/**
 * Per-viewer data about posts (Phase 7, docs/adr/0021). A cached post page is the same HTML for
 * everyone, so "liked by me" can't be in it, and its counts may be a minute old: the browser asks
 * GET /users/me/post-states once per page of posts and shows the answer over the cached values.
 */

/** The most ids one request may name: one page of the longest list. */
export const POST_STATES_MAX_IDS = 50;

const IDS_MESSAGE = `List 1 to ${POST_STATES_MAX_IDS} different post ids, separated by commas.`;

/**
 * Query string of GET /users/me/post-states: ids=<id>,<id>,… A repeated parameter (?ids=a&ids=b)
 * reaches here as an array and is refused, like anything that isn't one string.
 */
export const postStatesQuerySchema = z.object({
  ids: z.string({ error: IDS_MESSAGE }).transform((value, ctx) => {
    const ids = value.split(',');
    const valid =
      ids.length >= 1 &&
      ids.length <= POST_STATES_MAX_IDS &&
      ids.every(isPossibleUuid) &&
      new Set(ids).size === ids.length;
    if (!valid) {
      ctx.issues.push({ code: 'custom', message: IDS_MESSAGE, input: value });
      return z.NEVER;
    }
    return ids;
  }),
});

export type PostStatesQuery = z.output<typeof postStatesQuerySchema>;

/** One post as this viewer sees it: live counts, and whether they like it. */
export const postStateSchema = z.object({
  postId: z.string(),
  liked: z.boolean(),
  likeCount: z.number(),
  commentCount: z.number(),
});

export type PostState = z.infer<typeof postStateSchema>;

/** The answer of PUT and DELETE /posts/:id/like. */
export const likeResultSchema = z.object({ liked: z.boolean(), likeCount: z.number() });

export type LikeResult = z.infer<typeof likeResultSchema>;
