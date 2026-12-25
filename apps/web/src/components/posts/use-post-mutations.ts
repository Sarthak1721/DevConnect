'use client';

import { type Post, postContentSchema } from '@devconnect/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { refreshPostPages } from '@/lib/actions/refresh-post-pages';
import { ApiRequestError } from '@/lib/api-client';
import { invalidateOwnFollowState } from '@/lib/follows-api';
import { matchApiDetails } from '@/lib/form-errors';
import { addOwnPost, postKeys, type PostListData, removePost, replacePost } from '@/lib/posts-api';
import { searchKeys } from '@/lib/search-api';
import { getAccessToken, getSnapshot } from '@/lib/session';

/**
 * After the author's own change, two caches must catch up:
 *
 *  1. TanStack Query's lists in this tab. `initialData` (the server-rendered first page) only
 *     fills an EMPTY cache, so a list loaded earlier in the session would never see the change on
 *     its own: the new post is put on top, an edited post replaced, a deleted one removed, in every
 *     cached list. The default staleTime (30 s, lib/query-client.ts) stays: it's what keeps a
 *     server-rendered first page from being fetched again the moment it mounts. The personalized
 *     feed isn't one of these lists: it never holds the author's own posts (lib/feed-api.ts).
 *  2. The server's remote cache of the public pages, through the refreshPostPages Server Action.
 *     Its failure doesn't undo anything: the write has succeeded, and the pages catch up on their
 *     own (cacheLife).
 */
export function usePostCache() {
  const queryClient = useQueryClient();

  const refreshServer = useCallback(
    (postId: string) => refreshPostPages(getAccessToken(), postId).catch(() => false),
    [],
  );

  /** The author's own postCount moved: their profile's live counts are asked for again. */
  const refreshOwnCounts = useCallback(() => {
    const session = getSnapshot();
    if (session.status === 'authenticated') {
      void invalidateOwnFollowState(queryClient, session.user);
    }
  }, [queryClient]);

  const afterCreate = useCallback(
    async (post: Post) => {
      addOwnPost(queryClient, post);
      // It may match an earlier search, which would otherwise stay as it is for minutes.
      void queryClient.invalidateQueries({ queryKey: searchKeys.allPosts });
      refreshOwnCounts();
      return refreshServer(post.id);
    },
    [queryClient, refreshOwnCounts, refreshServer],
  );

  const afterEdit = useCallback(
    async (post: Post) => {
      queryClient.setQueriesData<PostListData>(
        { queryKey: postKeys.all },
        (data) => data && replacePost(data, post),
      );
      // Other searches may match its new words, or no longer match: ask again when one is next opened.
      // Not now ('none'), so the post doesn't vanish from the list while its author looks at it.
      void queryClient.invalidateQueries({ queryKey: searchKeys.allPosts, refetchType: 'none' });
      return refreshServer(post.id);
    },
    [queryClient, refreshServer],
  );

  const afterDelete = useCallback(
    async (id: string) => {
      queryClient.setQueriesData<PostListData>(
        { queryKey: postKeys.all },
        (data) => data && removePost(data, id),
      );
      refreshOwnCounts();
      return refreshServer(id);
    },
    [queryClient, refreshOwnCounts, refreshServer],
  );

  return { afterCreate, afterEdit, afterDelete };
}

/** The composer's and the editor's own check, with the API's rules (shared schema). */
export function contentProblem(content: string): string | undefined {
  return postContentSchema.safeParse(content).error?.issues[0]?.message;
}

/** The API's message when the uploaded image can't be used any more (a day old, or used). */
export function imageGoneMessage(error: unknown): string | undefined {
  if (!(error instanceof ApiRequestError)) return undefined;
  const isUpload = (path: string): path is 'image.uploadId' => path === 'image.uploadId';
  return matchApiDetails(error.details, isUpload)[0]?.message;
}

/** What to tell the author when the API refused a write. */
export function postErrorMessage(error: unknown): string {
  if (!(error instanceof ApiRequestError)) return 'Something went wrong. Please try again.';
  const [field] = matchApiDetails(
    error.details,
    (path): path is 'content' | 'image.alt' => path === 'content' || path === 'image.alt',
  );
  if (field) return field.message;
  if (error.code === 'RATE_LIMITED' && error.retryAfterSeconds !== undefined) {
    const minutes = Math.ceil(error.retryAfterSeconds / 60);
    return `Too many posts or edits. Please try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`;
  }
  return error.message;
}
