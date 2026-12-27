'use client';

import type { PostPage } from '@devconnect/shared';
import { useInfiniteQuery, type UseInfiniteQueryResult } from '@tanstack/react-query';
import { useId, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { useListFocus } from '@/hooks/use-list-focus';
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
  titleHidden,
  emptyText,
}: {
  source: PostListSource;
  initialPage: PostPage;
  title: string;
  titleHidden?: boolean;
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

  return (
    <PostListView
      pages={query.data.pages}
      more={query}
      title={title}
      titleHidden={titleHidden}
      emptyText={emptyText}
    />
  );
}

/** The part of useInfiniteQuery's result that "Load more" needs. */
type LoadMore = Pick<
  UseInfiniteQueryResult,
  'hasNextPage' | 'isFetchingNextPage' | 'isFetchNextPageError' | 'fetchNextPage'
>;

/**
 * The loaded pages of any post list (public, or the personalized feed), and "Load more". The posts are
 * stations of one line (docs/design/README.md).
 */
export function PostListView({
  pages,
  more,
  title,
  titleHidden = false,
  emptyText,
  moreErrorText = "More posts couldn't be loaded. Please try again.",
}: {
  pages: PostPage[];
  more: LoadMore;
  title: string;
  /** Only for screen readers, where the page's own heading says it already. */
  titleHidden?: boolean;
  /** Not needed by a caller that only shows the list when there are posts. */
  emptyText?: string;
  /** What to say when "Load more" failed. */
  moreErrorText?: string;
}) {
  const headingId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);

  const posts = pages.flatMap((page) => page.posts);
  // The viewer's likes and live counts: one request per loaded page (docs/adr/0021).
  const viewerOf = usePostStates(pages.map((page) => page.posts.map((post) => post.id)));

  const focus = useListFocus(
    posts.map((post) => post.id),
    headingRef,
  );

  return (
    <section aria-labelledby={headingId}>
      <h2
        id={headingId}
        ref={headingRef}
        tabIndex={-1}
        className={titleHidden ? 'sr-only' : 'mb-6.5 text-heading'}
      >
        {title}
      </h2>
      {posts.length === 0 ? (
        <p className="text-muted">{emptyText}</p>
      ) : (
        <ul>
          {posts.map((post, index) => (
            <PostCard
              key={post.id}
              as="li"
              post={post}
              viewer={viewerOf(post.id)}
              last={index === posts.length - 1}
              onDeleted={focus.beforeRemoval}
              articleRef={focus.register(post.id)}
            />
          ))}
        </ul>
      )}
      {more.hasNextPage && (
        <Button
          onClick={() => focus.loadMore(more.fetchNextPage)}
          disabled={more.isFetchingNextPage}
        >
          {more.isFetchingNextPage ? 'Loading…' : 'Load more'}
        </Button>
      )}
      {more.isFetchNextPageError && (
        <p role="alert" className="mt-3 text-danger">
          {moreErrorText}
        </p>
      )}
    </section>
  );
}
