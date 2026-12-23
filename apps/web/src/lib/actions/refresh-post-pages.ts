'use server';

import { apiSuccessSchema, isPossiblePostId, postSchema } from '@devconnect/shared';
import { updateTag } from 'next/cache';
import { commentsTag, LATEST_POSTS_TAG, postTag, userPostsTag } from '@/lib/post-tags';
import { usernameOfToken } from '@/lib/server/access-token';
import { apiOrigin } from '@/lib/server/api-origin';

/**
 * Read-your-own-writes for the post pages. The web app calls this right after the author creates,
 * edits or deletes a post, so /p/<id>, their profile's Posts section and /explore show the change
 * at once instead of the cached copies.
 *
 * A Server Action is a public HTTP endpoint, so it trusts nothing it is given (docs/auth.md):
 *  1. the post id must look like one before it is used in a tag or a URL;
 *  2. the API says whose access token this is (GET /auth/me);
 *  3. the API says whose post this is (GET /posts/:id). Someone else's post is refused; a post
 *     that no longer exists is fine (it was just deleted), and expiring its page shows "not found".
 * Only then are the three tags expired, with the caller's own username, never one they named;
 * for a post that is gone, its comments' tag too.
 *
 * Returns false when anything doesn't check out or the API can't be reached: the write itself has
 * already succeeded, and the cached pages catch up on their own (cacheLife).
 */
export async function refreshPostPages(accessToken: unknown, postId: unknown): Promise<boolean> {
  if (!isPossiblePostId(postId)) return false;
  const username = await usernameOfToken(accessToken);
  if (username === null) return false;

  let gone = false;
  try {
    const response = await fetch(`${apiOrigin}/api/v1/posts/${postId}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    });
    if (response.ok) {
      const post = apiSuccessSchema(postSchema).safeParse(await response.json());
      if (!post.success || post.data.data.author.username !== username) return false;
    } else if (response.status === 404) {
      gone = true;
    } else {
      return false;
    }
  } catch {
    return false; // network error or timeout
  }

  updateTag(postTag(postId));
  updateTag(userPostsTag(username));
  updateTag(LATEST_POSTS_TAG);
  // A deleted post's comments went with it (the cascade): drop their cached page too.
  if (gone) updateTag(commentsTag(postId));
  return true;
}
