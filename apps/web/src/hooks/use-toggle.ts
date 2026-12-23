'use client';

import { type Query, type QueryKey, useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { refetchMissingStates } from '@/lib/toggle-cache';
import {
  clickToggle,
  IDLE,
  settleToggle,
  shownToggle,
  type ToggleLocal,
  type ToggleValue,
} from '@/lib/toggle-state';

type ToggleOptions<TResult> = {
  /** One queue per item, e.g. like:<postId>. */
  scope: string;
  /** The viewer-state cache's value (or the cached page's, where there is no answer). */
  cached: ToggleValue;
  /** The prefix of the viewer-state queries, and which of them hold this item. */
  statesKey: QueryKey;
  holds: (key: QueryKey) => boolean;
  /** PUT for on, DELETE for off: both idempotent. */
  send: (on: boolean) => Promise<TResult>;
  /** Writes the API's answer into the cache. */
  onAnswer: (result: TResult) => void;
  errorMessage: (error: unknown) => string;
};

/**
 * An optimistic on/off button (Like, Follow) over TanStack Query. One mutation scope per item: its
 * requests run one after another, in click order, and each is idempotent, so the end state is the
 * last click's. The state logic is in lib/toggle-state.ts.
 */
export function useToggle<TResult>({
  scope,
  cached,
  statesKey,
  holds,
  send,
  onAnswer,
  errorMessage,
}: ToggleOptions<TResult>): { shown: ToggleValue; error: string | undefined; toggle: () => void } {
  const queryClient = useQueryClient();
  const [local, setLocal] = useState<ToggleLocal>(IDLE);
  // The latest local state for event handlers and callbacks, which may run between renders
  // (two clicks in a row, an answer arriving).
  const latest = useRef<ToggleLocal>(IDLE);

  function update(next: ToggleLocal) {
    latest.current = next;
    setLocal(next);
  }

  const mutation = useMutation({
    scope: { id: scope },
    mutationFn: send,
    // TanStack's optimistic-update recipe: stop refetches in flight, so an answer that left the
    // API before this change can't overwrite it in the cache.
    onMutate: () =>
      queryClient.cancelQueries({
        queryKey: statesKey,
        predicate: (query: Query) => holds(query.queryKey),
      }),
    // On the mutation itself, not mutate()'s callbacks: these still run if the button unmounts
    // mid-request (a navigation), so the cache never misses an answer.
    onSuccess: onAnswer,
    onSettled: async (_result, error) => {
      // The states request had failed, so the answer found no entry to go into: ask again, and
      // keep the optimistic value until then. Only for the last request in the queue; an entry
      // with data is never refetched.
      if (!error && latest.current.pending === 1) {
        await refetchMissingStates(queryClient, statesKey, holds);
      }
      update(settleToggle(latest.current, error ? errorMessage(error) : undefined));
    },
  });

  function toggle() {
    const { local: next, target } = clickToggle(latest.current, cached);
    update(next);
    mutation.mutate(target.on);
  }

  return { shown: shownToggle(local, cached), error: local.error, toggle };
}
