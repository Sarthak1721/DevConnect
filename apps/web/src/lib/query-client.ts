import { QueryClient } from '@tanstack/react-query';
import { ApiRequestError } from './api-client';
import { getSnapshot, type SessionState, subscribe } from './session';

/**
 * TanStack Query's cache of private data (docs/adr/0015). It holds one person's data, so it must
 * never outlive their session: whenever the signed-in user changes (sign-out, or another account
 * signing in), the whole cache is cleared. Query keys also start with the user id
 * (['me', userId, ...]) as a second safeguard.
 */

/** The signed-in user's id; null when signed out; undefined while the session is still loading. */
export function sessionUserId(state: SessionState): string | null | undefined {
  if (state.status === 'loading') return undefined;
  return state.status === 'authenticated' ? state.user.id : null;
}

/**
 * Clear when the identity changes from one known value to another. A token refresh re-announces
 * the same user (no clear); the first restore after a page load starts from "loading", when the
 * cache is empty anyway.
 */
export function shouldClearCache(
  previous: string | null | undefined,
  next: string | null | undefined,
): boolean {
  return previous !== undefined && next !== previous;
}

function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        // An editor whose data refetches when the window regains focus could change under the
        // person typing; they reload the page if they want fresh data.
        refetchOnWindowFocus: false,
        // Retrying a 4xx can't help (the request itself is wrong, or not allowed).
        retry: (failureCount, error) =>
          failureCount < 2 &&
          !(error instanceof ApiRequestError && error.status >= 400 && error.status < 500),
      },
    },
  });
}

let browserQueryClient: QueryClient | undefined;

/**
 * On the server: a new client for every render, so two visitors never share one. In the browser:
 * one client for the page's lifetime, watching the session from the moment it's created, whether
 * or not a component using it is on screen.
 */
export function getQueryClient(): QueryClient {
  if (typeof window === 'undefined') return createQueryClient();
  if (browserQueryClient) return browserQueryClient;

  const client = createQueryClient();
  let currentUserId = sessionUserId(getSnapshot());
  subscribe(() => {
    const nextUserId = sessionUserId(getSnapshot());
    if (shouldClearCache(currentUserId, nextUserId)) client.clear();
    currentUserId = nextUserId;
  });
  browserQueryClient = client;
  return client;
}
