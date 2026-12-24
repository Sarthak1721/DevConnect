import type { PostPage } from '@devconnect/shared';
import type { QueryClient } from '@tanstack/react-query';
import { fetchPage, type PostListData } from './posts-api';

/**
 * The personalized feed (docs/adr/0024): the posts of the people the viewer follows. Private data,
 * so its key starts with ['me', userId, …]: it is fetched by the browser, never part of a page
 * cached for everyone, and dropped when the user changes (lib/query-client.ts).
 *
 * The viewer's own posts aren't in it, so their own create, edit and delete leave it alone
 * (use-post-mutations.ts only touches the ['posts', …] lists).
 */
export const feedKeys = {
  list: (userId: string) => ['me', userId, 'feed'] as const,
};

export function fetchFeedPage(cursor: string | null, signal?: AbortSignal): Promise<PostPage> {
  return fetchPage('/feed', cursor, signal, { auth: true });
}

type LoadedPages = Pick<PostListData, 'pages'>;

export type FeedScreen = 'loading' | 'error' | 'empty' | 'posts';

/**
 * What /feed shows. An empty feed stays "empty" while it is fetched again in the background (on a
 * later visit, or when a lost connection returns): going back to "loading" would take away the
 * list the person is reading below the prompt.
 */
export function feedScreen(query: { data: LoadedPages | undefined; isError: boolean }): FeedScreen {
  if (query.data === undefined) return query.isError ? 'error' : 'loading';
  return hasPosts(query.data) ? 'posts' : 'empty';
}

/** Whether the first page has posts. If it has none, no later page exists either. */
function hasPosts(data: LoadedPages): boolean {
  return (data.pages[0]?.posts.length ?? 0) > 0;
}

/**
 * After the viewer followed or unfollowed someone, the feed is out of date.
 *
 *  - With posts in it: marked stale. They stay on screen until the next visit has the new ones.
 *  - Empty, or not loaded yet: reset, so the next visit starts from "loading" instead of showing
 *    "Follow developers…" to someone who just did. "Not loaded yet" matters when the person opened
 *    /feed before the follow was answered: marking a query stale doesn't restart a first request
 *    that is already running, so its answer, from before the follow, would stay on screen.
 *
 * If /feed is on screen, both fetch it again at once.
 */
export function refreshFeedAfterFollow(queryClient: QueryClient, userId: string): Promise<void> {
  const queryKey = feedKeys.list(userId);
  const data = queryClient.getQueryData<PostListData>(queryKey);
  return data && hasPosts(data)
    ? queryClient.invalidateQueries({ queryKey })
    : queryClient.resetQueries({ queryKey });
}
