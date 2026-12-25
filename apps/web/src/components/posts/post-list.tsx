'use client';

import type { PostPage } from '@devconnect/shared';
import { useInfiniteQuery, type UseInfiniteQueryResult } from '@tanstack/react-query';
import { useEffect, useId, useRef } from 'react';
import { usePostStates } from '@/hooks/use-post-states';
import { fetchLatestPage, fetchUserPage, postKeys } from '@/lib/posts-api';
import { PostCard } from './post-card';

export type PostListSource = { kind: 'latest' } | { kind: 'user'; username: string };

/**
 * A public list of posts, newest first. The first page arrives rendered by the server (from the
 * remote cache) and becomes the query's initialData; "Load more" fetches the next pages from the API
 * with the previous page's cursor (TanStack Query's useInfiniteQuery).
 */
export function PostList({
  source,
  initialPage,
  title,
  emptyText,
}: {
  source: PostListSource;
  initialPage: PostPage;
  title: string;
  emptyText: string;
}) {
  const query = useInfiniteQuery({
    queryKey: source.kind === 'latest' ? postKeys.latest() : postKeys.byUser(source.username),
    queryFn: ({ pageParam, signal }) =>
      source.kind === 'latest'
        ? fetchLatestPage(pageParam, signal)
        : fetchUserPage(source.username, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    // Only used when this list isn't cached yet in this tab (see use-post-mutations.ts).
    initialData: { pages: [initialPage], pageParams: [null] },
  });

  return <PostListView pages={query.data.pages} more={query} title={title} emptyText={emptyText} />;
}

/** The part of useInfiniteQuery's result that "Load more" needs. */
type LoadMore = Pick<
  UseInfiniteQueryResult,
  'hasNextPage' | 'isFetchingNextPage' | 'isFetchNextPageError' | 'fetchNextPage'
>;

/** The loaded pages of any post list (public, or the personalized feed), and "Load more". */
export function PostListView({
  pages,
  more,
  title,
  emptyText,
  moreErrorText = "More posts couldn't be loaded. Please try again.",
}: {
  pages: PostPage[];
  more: LoadMore;
  title: string;
  /** Not needed by a caller that only shows the list when there are posts. */
  emptyText?: string;
  /** What to say when "Load more" failed. */
  moreErrorText?: string;
}) {
  const headingId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const articles = useRef(new Map<string, HTMLElement>());
  // Where focus goes once a deleted post has left the list (see onDeleted). A ref, not state:
  // setting it must not render anything by itself.
  const focusAfterDelete = useRef<string | null>(null);

  const posts = pages.flatMap((page) => page.posts);
  // The viewer's likes and live counts: one request per loaded page (docs/adr/0021).
  const viewerOf = usePostStates(pages.map((page) => page.posts.map((post) => post.id)));

  // Runs when the list changes, which is when the deleted post has gone from the cache.
  useEffect(() => {
    const target = focusAfterDelete.current;
    if (target === null) return;
    focusAfterDelete.current = null;
    (articles.current.get(target) ?? headingRef.current)?.focus();
  }, [posts]);

  /** Focus moves to the next post, else the previous one, else the list's heading. */
  function onDeleted(id: string) {
    const index = posts.findIndex((post) => post.id === id);
    const neighbour = posts[index + 1] ?? posts[index - 1];
    // No neighbour: no article matches, so the heading gets focus.
    focusAfterDelete.current = neighbour ? neighbour.id : '';
  }

  return (
    <section aria-labelledby={headingId} className="space-y-4">
      <h2
        id={headingId}
        ref={headingRef}
        tabIndex={-1}
        className="font-mono text-sm tracking-wide text-muted uppercase focus-visible:outline-2 focus-visible:outline-accent"
      >
        {title}
      </h2>
      {posts.length === 0 ? (
        <p className="text-muted">{emptyText}</p>
      ) : (
        <ul className="space-y-4">
          {posts.map((post) => (
            <li key={post.id}>
              <PostCard
                post={post}
                viewer={viewerOf(post.id)}
                onDeleted={onDeleted}
                articleRef={(element) => {
                  if (element) articles.current.set(post.id, element);
                  else articles.current.delete(post.id);
                }}
              />
            </li>
          ))}
        </ul>
      )}
      {more.hasNextPage && (
        <button
          type="button"
          onClick={() => void more.fetchNextPage()}
          disabled={more.isFetchingNextPage}
          className="rounded-md border border-line px-4 py-2 text-sm font-medium hover:bg-surface focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60"
        >
          {more.isFetchingNextPage ? 'Loading…' : 'Load more'}
        </button>
      )}
      {more.isFetchNextPageError && (
        <p role="alert" className="text-sm text-danger">
          {moreErrorText}
        </p>
      )}
    </section>
  );
}
