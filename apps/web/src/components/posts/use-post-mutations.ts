'use client';

import { type Post, postContentSchema } from '@devconnect/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { refreshPostPages } from '@/lib/actions/refresh-post-pages';
import { ApiRequestError } from '@/lib/api-client';
import { invalidateOwnFollowState } from '@/lib/follows-api';
import { matchApiDetails } from '@/lib/form-errors';
import { postKeys, type PostListData, prependPost, removePost, replacePost } from '@/lib/posts-api';
import { getAccessToken, getSnapshot } from '@/lib/session';

/**
 * After the author's own change, two caches must catch up:
 *
 *  1. TanStack Query's lists in this tab. `initialData` (the server-rendered first page) only
 *     fills an EMPTY cache, so a list loaded earlier in the session would never see the change on
 *     its own: the new post is put on top, an edited post replaced, a deleted one removed, in every
 *     cached list. The default staleTime (30 s, lib/query-client.ts) stays: it's what keeps a
 *     server-rendered first page from being fetched again the moment it mounts.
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
      for (const key of [postKeys.latest(), postKeys.byUser(post.author.username)]) {
        // Only a list that is cached gets the post. One that isn't loaded yet starts from the
        // server's first page, which the action below has just expired, so it comes fresh.
        if (queryClient.getQueryData<PostListData>(key)) {
          queryClient.setQueryData<PostListData>(key, (data) => data && prependPost(data, post));
        }
      }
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

/** What to tell the author when the API refused a write. */
export function postErrorMessage(error: unknown): string {
  if (!(error instanceof ApiRequestError)) return 'Something went wrong. Please try again.';
  const [field] = matchApiDetails(error.details, (path): path is 'content' => path === 'content');
  if (field) return field.message;
  if (error.code === 'RATE_LIMITED' && error.retryAfterSeconds !== undefined) {
    const minutes = Math.ceil(error.retryAfterSeconds / 60);
    return `Too many posts or edits. Please try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`;
  }
  return error.message;
}
