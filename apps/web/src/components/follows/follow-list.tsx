'use client';

import type { FollowUser } from '@devconnect/shared';
import { useInfiniteQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useId } from 'react';
import { QueryProvider } from '@/components/providers/query-provider';
import { Avatar } from '@/components/ui/avatar';
import { useFollow } from '@/hooks/use-follow';
import { useFollowStates } from '@/hooks/use-follow-states';
import { useSession } from '@/hooks/use-session';
import {
  fetchFollowPage,
  followListKeys,
  type FollowListKind,
  type FollowViewer,
} from '@/lib/follows-api';
import { FollowButton, FollowError, FollowsYouBadge } from './follow-button';

const BUTTON =
  'rounded-md border border-line px-4 py-2 text-sm font-medium hover:bg-surface focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60';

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
  const viewerOf = useFollowStates(pages.map((page) => page.users.map((user) => user.username)));
  // A follow made between two page requests can't repeat a row (keyset paging), but someone who
  // unfollows and follows again moves to the top: show them once.
  const rows = [
    ...new Map(pages.flatMap((page) => page.users).map((user) => [user.username, user])).values(),
  ];

  if (query.data === undefined) {
    if (query.isError) {
      return (
        <div className="space-y-3">
          <p role="alert" className="text-muted">
            This list couldn&apos;t be loaded. DevConnect may be waking up after a quiet spell.
          </p>
          <button type="button" onClick={() => void query.refetch()} className={BUTTON}>
            Try again
          </button>
        </div>
      );
    }
    return (
      <p role="status" className="text-sm text-muted">
        Loading… If DevConnect has been quiet for a while, waking it can take up to a minute.
      </p>
    );
  }
  if (rows.length === 0) return <p className="text-muted">{EMPTY[kind]}</p>;

  return (
    <div className="space-y-4">
      <ul className="space-y-3">
        {rows.map((user) => (
          <li key={user.username}>
            <Row user={user} viewer={viewerOf(user.username)} />
          </li>
        ))}
      </ul>
      {query.hasNextPage && (
        <button
          type="button"
          onClick={() => void query.fetchNextPage()}
          disabled={query.isFetchingNextPage}
          className={BUTTON}
        >
          {query.isFetchingNextPage ? 'Loading…' : 'Load more'}
        </button>
      )}
      {query.isFetchNextPageError && (
        <p role="alert" className="text-sm text-danger">
          More developers couldn&apos;t be loaded. Please try again.
        </p>
      )}
    </div>
  );
}

function Row({ user, viewer }: { user: FollowUser; viewer: FollowViewer }) {
  const headingId = useId();
  const session = useSession();
  const { shown, error, toggle } = useFollow(user.username, viewer);
  const canFollow = session.status === 'authenticated' && session.user.username !== user.username;

  return (
    <article
      aria-labelledby={headingId}
      className="space-y-2 rounded-lg border border-line bg-surface p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <Avatar person={user} size={40} />
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <Link
                id={headingId}
                href={`/u/${user.username}`}
                className="font-medium break-words hover:underline"
              >
                {user.name} <span className="font-mono text-sm text-muted">@{user.username}</span>
              </Link>
              {shown.followsMe && <FollowsYouBadge />}
            </div>
            {user.headline && <p className="text-sm break-words text-muted">{user.headline}</p>}
          </div>
        </div>
        {canFollow && (
          <FollowButton
            name={user.name}
            following={shown.following}
            disabled={viewer.status !== 'ready'}
            onClick={toggle}
          />
        )}
      </div>
      <FollowError message={error} />
    </article>
  );
}
