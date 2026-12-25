'use client';

import type { PostSearchSort } from '@devconnect/shared';
import { useInfiniteQuery } from '@tanstack/react-query';
import { PostListView } from '@/components/posts/post-list';
import { PostSkeleton } from '@/components/posts/post-skeleton';
import {
  fetchPostSearch,
  resultsSummary,
  SEARCH_STALE_MS,
  searchKeys,
  searchProblem,
  withoutRepeatedPosts,
} from '@/lib/search-api';
import { OtherSearch, SearchFailed } from './search-messages';

export function PostResults({ q, sort }: { q: string; sort: PostSearchSort }) {
  const query = useInfiniteQuery({
    queryKey: searchKeys.posts(sort, q),
    queryFn: ({ pageParam, signal }) => fetchPostSearch(q, sort, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    staleTime: SEARCH_STALE_MS,
  });
  const pages = query.data && withoutRepeatedPosts(query.data.pages);
  const count = pages?.reduce((sum, page) => sum + page.posts.length, 0) ?? 0;

  return (
    <div className="space-y-4">
      {/* Always there: a screen reader only reads out a change inside an element it already knows. */}
      <p role="status" className="text-sm text-muted">
        {count > 0 && resultsSummary(count, query.hasNextPage, 'post', 'posts')}
        {pages && count === 0 && 'No posts found.'}
      </p>
      {pages ? (
        // Also without posts: after deleting the only result, focus goes to the list's heading.
        <PostListView
          pages={pages}
          more={query}
          title={sort === 'newest' ? 'Newest matches' : 'Best matches'}
          moreErrorText={searchProblem(query.error).message}
          emptyText="Try fewer or other words. Only whole words are found, not parts of them."
        />
      ) : query.isError ? (
        <SearchFailed error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <PostSkeleton label="Searching…" />
      )}
      {pages && count === 0 && <OtherSearch q={q} type="people" />}
    </div>
  );
}
