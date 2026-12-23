'use client';

import type { PostState } from '@devconnect/shared';
import { useQueries } from '@tanstack/react-query';
import { useCallback } from 'react';
import { fetchPostStates, postStateKeys, type Viewer } from '@/lib/post-states-api';
import { useSession } from './use-session';

/**
 * The viewer's state of the posts on screen (docs/adr/0021): one GET /users/me/post-states per
 * group of ids (each loaded page of a list; /p/<id>: its one post), never one per post. Only once
 * the session is authenticated: signed out, or while the session loads, nothing is asked and the
 * cards show the cached counts.
 *
 * Returns viewerOf(postId), what that post's card shows (see Viewer).
 */
export function usePostStates(groups: readonly (readonly string[])[]): (postId: string) => Viewer {
  const session = useSession();
  const userId = session.status === 'authenticated' ? session.user.id : null;
  const asked = groups.filter((ids) => ids.length > 0);

  const results = useQueries({
    queries: asked.map((ids) => ({
      queryKey: postStateKeys.page(userId ?? '', ids),
      queryFn: ({ signal }: { signal: AbortSignal }) => fetchPostStates(ids, signal),
      enabled: userId !== null,
      // A page whose ids change (a new post on top) keeps showing the previous answer until the
      // new one arrives, instead of disabling every Like button on it for a moment.
      placeholderData: (previous: PostState[] | undefined) => previous,
    })),
  });

  return useCallback(
    (postId: string): Viewer => {
      if (session.status === 'loading') return { status: 'loading' };
      if (session.status === 'anonymous') return { status: 'anonymous' };
      const index = asked.findIndex((ids) => ids.includes(postId));
      const result = index >= 0 ? results[index] : undefined;
      if (result?.data) {
        return { status: 'ready', state: result.data.find((state) => state.postId === postId) };
      }
      // A failed request leaves the cached counts on screen, with a working Like button. isFetched,
      // not isError: it stays true while a failed request is asked again (lib/toggle-cache.ts), so
      // the button isn't replaced under the person using it.
      if (result?.isFetched) return { status: 'ready', state: undefined };
      return { status: 'loading' };
    },
    [session.status, asked, results],
  );
}
