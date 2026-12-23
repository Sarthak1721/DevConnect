import type { QueryClient, QueryKey } from '@tanstack/react-query';

/**
 * Asks again for the viewer states of an item whose earlier request failed. Such an entry has no
 * data, so a successful like has nowhere to be written, and the button would fall back to the
 * cached page's "not liked" although the API saved it. Entries with data are left alone: they
 * already hold the API's answer, and an ordinary like costs no extra request.
 *
 * Resolves once the answers are in (or have failed again); never rejects.
 */
export function refetchMissingStates(
  queryClient: QueryClient,
  statesKey: QueryKey,
  holds: (key: QueryKey) => boolean,
): Promise<void> {
  return queryClient.invalidateQueries({
    queryKey: statesKey,
    predicate: (query) => query.state.data === undefined && holds(query.queryKey),
  });
}
