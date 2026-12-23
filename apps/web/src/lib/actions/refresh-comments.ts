'use server';

import { isPossiblePostId } from '@devconnect/shared';
import { updateTag } from 'next/cache';
import { commentsTag } from '@/lib/post-tags';
import { usernameOfToken } from '@/lib/server/access-token';

/**
 * Read-your-own-writes for a post's comments: the web app calls this right after the viewer's own
 * comment, reply or delete, so /p/<id> shows the change at once, also after a reload, instead of
 * the cached first page (up to a minute old).
 *
 * A Server Action is a public HTTP endpoint, so it trusts nothing it is given (docs/auth.md):
 *  1. the post id must look like one before it goes into a tag;
 *  2. the caller must be signed in: the API says whose access token this is (GET /auth/me).
 * It doesn't check that the caller's comment is on this post: their comment can be anywhere in
 * the thread, and a delete leaves nothing to check. So any signed-in user can expire any post's
 * comments (a known limitation, docs/deployment.md): the worst case is one extra fetch of a page.
 *
 * Returns false when anything doesn't check out or the API can't be reached: the write itself has
 * already succeeded, and the cached page catches up on its own within a minute.
 */
export async function refreshComments(accessToken: unknown, postId: unknown): Promise<boolean> {
  if (!isPossiblePostId(postId)) return false;
  if ((await usernameOfToken(accessToken)) === null) return false;
  updateTag(commentsTag(postId));
  return true;
}
