'use client';

import { useInfiniteQuery } from '@tanstack/react-query';
import { PersonRow } from '@/components/people/person-row';
import { QueryProvider } from '@/components/providers/query-provider';
import { Button } from '@/components/ui/button';
import { Failure } from '@/components/ui/failure';
import { pagesWithStates, useFollowStates } from '@/hooks/use-follow-states';
import { useListFocus } from '@/hooks/use-list-focus';
import { fetchFollowPage, followListKeys, type FollowListKind } from '@/lib/follows-api';
import { uniqueBy } from '@/lib/list';

const EMPTY: Record<FollowListKind, string> = {
  followers: 'No followers yet.',
  following: 'Not following anyone yet.',
};

type Props = { kind: FollowListKind; username: string };

/**
 * The rows of /u/<username>/followers and /following, newest follow first. Fetched by the browser
 * from the API and not server-cached: other people's actions change these lists all the time, and
 * nobody needs them at once after a cold start (docs/adr/0023).
 */
export function FollowList(props: Props) {
  return (
    <QueryProvider>
      <List {...props} />
    </QueryProvider>
  );
}

function List({ kind, username }: Props) {
  const query = useInfiniteQuery({
    queryKey: followListKeys.list(kind, username),
    queryFn: ({ pageParam, signal }) => fetchFollowPage(kind, username, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
  });
  const pages = query.data?.pages ?? [];
  // One follow-states request per loaded page of rows, never one per row.
  const usernamesOf = (page: (typeof pages)[number]) => page.users.map((user) => user.username);
  const viewerOf = useFollowStates(pages.map(usernamesOf));
  const known = pagesWithStates(pages, usernamesOf, viewerOf);
  // A follow made between two page requests can't repeat a row (keyset paging), but someone who
  // unfollows and follows again moves to the top: show them once.
  const rows = uniqueBy(
    known.flatMap((page) => page.users),
    (user) => user.username,
  );
  const focus = useListFocus(rows.map((user) => user.username));

  if (known.length === 0) {
    if (query.isError) {
      return (
        <Failure
          message="This list couldn't be loaded. DevConnect may be waking up after a quiet spell."
          onRetry={() => void query.refetch()}
        />
      );
    }
    return (
      <p role="status" className="text-small text-muted">
        Loading… If DevConnect has been quiet for a while, waking it can take up to a minute.
      </p>
    );
  }
  if (rows.length === 0) return <p className="text-muted">{EMPTY[kind]}</p>;

  return (
    <div className="space-y-4">
      <ul>
        {rows.map((user) => (
          <li key={user.username}>
            <PersonRow
              user={user}
              viewer={viewerOf(user.username)}
              articleRef={focus.register(user.username)}
            />
          </li>
        ))}
      </ul>
      {query.hasNextPage && (
        <Button
          onClick={() => focus.loadMore(query.fetchNextPage)}
          disabled={query.isFetchingNextPage || known.length < pages.length}
        >
          {query.isFetchingNextPage || known.length < pages.length ? 'Loading…' : 'Load more'}
        </Button>
      )}
      {query.isFetchNextPageError && (
        <p role="alert" className="text-danger">
          More developers couldn&apos;t be loaded. Please try again.
        </p>
      )}
    </div>
  );
}
