'use client';

import { useInfiniteQuery } from '@tanstack/react-query';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { feedKeys, feedScreen, fetchFeedPage } from '@/lib/feed-api';
import { searchHref } from '@/lib/search-address';
import { PostListView } from './post-list';
import { PostSkeleton } from './post-skeleton';

/**
 * The posts of the people this user follows, fetched by the browser (docs/adr/0024). When there
 * are none, a prompt and `latestPosts`: the latest posts from everyone, rendered by the server.
 */
export function FeedPosts({ userId, latestPosts }: { userId: string; latestPosts: ReactNode }) {
  const query = useInfiniteQuery({
    queryKey: feedKeys.list(userId),
    queryFn: ({ pageParam, signal }) => fetchFeedPage(pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
  });

  switch (feedScreen(query)) {
    case 'loading':
      return <PostSkeleton label="Loading your feed…" />;
    case 'error':
      return (
        <div className="space-y-3">
          <p role="alert" className="text-muted">
            Your feed couldn&apos;t be loaded. DevConnect may be waking up after a quiet spell.
          </p>
          <button
            type="button"
            onClick={() => void query.refetch()}
            className="rounded-md border border-line px-4 py-2 text-sm font-medium hover:bg-surface focus-visible:outline-2 focus-visible:outline-accent"
          >
            Try again
          </button>
        </div>
      );
    case 'empty':
      return (
        <div className="space-y-8">
          <div className="space-y-2 rounded-lg border border-line bg-surface p-6">
            <h2 className="text-xl font-semibold tracking-tight">
              Follow developers to fill your feed
            </h2>
            <p className="text-sm text-muted">
              Posts by the people you follow show up here.{' '}
              <Link href="/explore" className="font-medium text-ink underline underline-offset-4">
                Find developers on Explore
              </Link>{' '}
              or{' '}
              <Link
                href={searchHref({ q: '', type: 'people' })}
                className="font-medium text-ink underline underline-offset-4"
              >
                search for people
              </Link>
            </p>
          </div>
          {latestPosts}
        </div>
      );
    case 'posts':
      return (
        <PostListView pages={query.data?.pages ?? []} more={query} title="From people you follow" />
      );
  }
}
