import 'server-only';

import {
  apiSuccessSchema,
  type CommentPage,
  commentSchema,
  isPossiblePostId,
  listMetaSchema,
} from '@devconnect/shared';
import { cacheLife, cacheTag } from 'next/cache';
import { z } from 'zod';
import { authorTags, commentsTag } from '@/lib/post-tags';
import { serverFetch } from './server-fetch';

// The same timeout as the post pages (lib/server/posts.ts): above the API's cold start on Render.
const API_TIMEOUT_MS = 60_000;

const listResponse = apiSuccessSchema(z.array(commentSchema)).extend({ meta: listMetaSchema });

/**
 * The first page of a post's top-level comments, for /p/<id>, from the remote cache (tag
 * comments:<postId>, lifetime 'frequent'): other people's comments show within about a minute,
 * the viewer's own at once (refreshComments expires the tag). null when the post doesn't exist.
 *
 * A failure throws and is never cached: the comments section shows its own error with a retry,
 * and the next visit asks again.
 */
export async function getCommentsFirstPage(postId: string): Promise<CommentPage | null> {
  if (!isPossiblePostId(postId)) return null;
  return fetchCommentsFirstPage(postId);
}

async function fetchCommentsFirstPage(postId: string): Promise<CommentPage | null> {
  'use cache: remote';
  cacheTag(commentsTag(postId));

  const response = await serverFetch(`/posts/${postId}/comments`, {
    signal: AbortSignal.timeout(API_TIMEOUT_MS),
  });
  if (response.status === 404) {
    cacheLife('minutes'); // as for the post itself: a miss isn't kept long
    return null;
  }
  if (!response.ok) throw new Error(`Comments request failed with HTTP ${response.status}`);

  cacheLife('frequent');
  const parsed = listResponse.parse(await response.json());
  cacheTag(...authorTags(parsed.data)); // at most 20 comments
  return { comments: parsed.data, nextCursor: parsed.meta.nextCursor };
}
