import {
  type LikeResult,
  likeResultSchema,
  type Post,
  type PostState,
  postStateSchema,
} from '@devconnect/shared';
import { z } from 'zod';
import { apiFetch } from './api-client';

/**
 * The viewer's own view of posts (docs/adr/0021): whether they like each one, and live counts.
 *
 * A cached post page is the same HTML for everyone, with counts up to a minute old. Once the
 * session is known, the browser asks GET /users/me/post-states once per page of posts (never once
 * per post) and shows the answer over the cached values. Private data, so the keys start with
 * ['me', userId, …] and the cache is cleared when the user changes (lib/query-client.ts).
 */
export const postStateKeys = {
  all: (userId: string) => ['me', userId, 'post-states'] as const,
  page: (userId: string, ids: readonly string[]) =>
    ['me', userId, 'post-states', ids.join(',')] as const,
};

/** The ids a post-states query asked for, read back from its key (see postStateKeys.page). */
export function idsOfKey(key: readonly unknown[]): string[] {
  const joined = key[3];
  return typeof joined === 'string' && joined !== '' ? joined.split(',') : [];
}

export function fetchPostStates(
  ids: readonly string[],
  signal?: AbortSignal,
): Promise<PostState[]> {
  return apiFetch(`/users/me/post-states?ids=${ids.join(',')}`, {
    auth: true,
    schema: z.array(postStateSchema),
    signal,
  });
}

/** PUT (like) or DELETE (unlike): both idempotent, both answer the new count. */
export function setLike(postId: string, liked: boolean): Promise<LikeResult> {
  return apiFetch(`/posts/${postId}/like`, {
    method: liked ? 'PUT' : 'DELETE',
    auth: true,
    schema: likeResultSchema,
  });
}

/**
 * What the viewer sees on a post's card:
 *  - loading: the session or the viewer's state isn't known yet (the cached counts, no Like yet);
 *  - anonymous: signed out (the cached counts, and a sign-in link instead of Like);
 *  - ready: the API's live answer (state undefined: the post wasn't in it, e.g. just deleted).
 */
export type Viewer =
  | { status: 'loading' }
  | { status: 'anonymous' }
  | { status: 'ready'; state: PostState | undefined };

export type ShownCounts = { liked: boolean; likeCount: number; commentCount: number };

/** The viewer's state laid over the cached post: live values win, the cache fills the gaps. */
export function overlayPostState(post: Post, viewer: Viewer): ShownCounts {
  const state = viewer.status === 'ready' ? viewer.state : undefined;
  return {
    liked: state?.liked ?? false,
    likeCount: state?.likeCount ?? post.likeCount,
    commentCount: state?.commentCount ?? post.commentCount,
  };
}

/** A like's answer written into one post-states list (unchanged if the post isn't in it). */
export function applyLikeResult(
  states: PostState[],
  postId: string,
  result: LikeResult,
): PostState[] {
  return states.map((state) =>
    state.postId === postId
      ? { ...state, liked: result.liked, likeCount: result.likeCount }
      : state,
  );
}
