'use client';

import { type QueryKey, useQueries } from '@tanstack/react-query';
import { useCallback } from 'react';
import type { ViewerState } from '@/lib/viewer-state';
import { useSession } from './use-session';

/**
 * The viewer's state of the items on screen (docs/adr/0021, 0023): one request per group of names
 * (each loaded page of a list, or one item's own page), never one per item. Only once the session
 * is authenticated: signed out, or while the session loads, nothing is asked and the page shows
 * its cached values.
 *
 * `source` must be a constant defined outside the component. Returns viewerOf(name).
 */
export type StatesSource<TState> = {
  key: (userId: string, names: readonly string[]) => QueryKey;
  fetch: (names: readonly string[], signal: AbortSignal) => Promise<TState[]>;
  nameOf: (state: TState) => string;
};

export function useViewerStates<TState>(
  source: StatesSource<TState>,
  groups: readonly (readonly string[])[],
): (name: string) => ViewerState<TState> {
  const session = useSession();
  const userId = session.status === 'authenticated' ? session.user.id : null;
  const asked = groups.filter((names) => names.length > 0);

  const results = useQueries({
    queries: asked.map((names) => ({
      queryKey: source.key(userId ?? '', names),
      queryFn: ({ signal }: { signal: AbortSignal }) => source.fetch(names, signal),
      enabled: userId !== null,
      // A page whose names change (a new post on top) keeps showing the previous answer until the
      // new one arrives, instead of disabling every button on it for a moment.
      placeholderData: (previous: TState[] | undefined) => previous,
    })),
  });

  return useCallback(
    (name: string): ViewerState<TState> => {
      if (session.status === 'loading') return { status: 'loading' };
      if (session.status === 'anonymous') return { status: 'anonymous' };
      const index = asked.findIndex((names) => names.includes(name));
      const result = index >= 0 ? results[index] : undefined;
      if (result?.data) {
        return {
          status: 'ready',
          state: result.data.find((state) => source.nameOf(state) === name),
        };
      }
      // A failed request leaves the cached values on screen, with a working button. isFetched,
      // not isError: it stays true while a failed request is asked again (lib/toggle-cache.ts), so
      // the button isn't replaced under the person using it.
      if (result?.isFetched) return { status: 'ready', state: undefined };
      return { status: 'loading' };
    },
    [session.status, asked, results, source],
  );
}
