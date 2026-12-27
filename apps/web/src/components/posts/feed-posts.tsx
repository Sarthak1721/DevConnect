'use client';

import type { AuthUser } from '@devconnect/shared';
import { useInfiniteQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { Avatar } from '@/components/ui/avatar';
import { ButtonLink } from '@/components/ui/button';
import { Failure } from '@/components/ui/failure';
import { LineItem } from '@/components/ui/line-item';
import { feedKeys, feedScreen, fetchFeedPage } from '@/lib/feed-api';
import { hueOf } from '@/lib/hues';
import { searchHref } from '@/lib/search-address';
import { PostListView } from './post-list';
import { PostSkeleton } from './post-skeleton';

/**
 * The posts of the people this user follows, fetched by the browser (docs/adr/0024). When there
 * are none, a prompt and `latestPosts`: the latest posts from everyone, rendered by the server.
 */
export function FeedPosts({ user, latestPosts }: { user: AuthUser; latestPosts: ReactNode }) {
  const query = useInfiniteQuery({
    queryKey: feedKeys.list(user.id),
    queryFn: ({ pageParam, signal }) => fetchFeedPage(pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
  });

  switch (feedScreen(query)) {
    case 'loading':
      return <PostSkeleton label="Loading your feed…" />;
    case 'error':
      return (
        <Failure
          message="Your feed couldn't be loaded. DevConnect may be waking up after a quiet spell."
          onRetry={() => void query.refetch()}
        />
      );
    case 'empty':
      return (
        // The attribute hides "New from everyone" beside the feed (latest-aside.tsx): the same posts follow here.
        <div data-empty-feed>
          <LineItem
            as="div"
            hue={hueOf(user.username)}
            size="post"
            last
            node={<Avatar person={user} />}
          >
            <h2 className="text-sub">Nobody here yet</h2>
            <p className="text-muted">Follow people, and their posts appear on your line.</p>
            <div>
              <ButtonLink
                href={searchHref({ q: '', type: 'people' })}
                variant="primary"
                size="small"
              >
                Find people
              </ButtonLink>
            </div>
          </LineItem>
          <div className="pt-8">{latestPosts}</div>
        </div>
      );
    case 'posts':
      return (
        <PostListView
          pages={query.data?.pages ?? []}
          more={query}
          title="From people you follow"
          titleHidden
        />
      );
  }
}
