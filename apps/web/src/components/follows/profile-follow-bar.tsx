'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { QueryProvider } from '@/components/providers/query-provider';
import { useFollow } from '@/hooks/use-follow';
import { useFollowStates } from '@/hooks/use-follow-states';
import { useSession } from '@/hooks/use-session';
import type { ProfileCounts } from '@/lib/follows-api';
import { FollowButton, FollowError, FollowsYouBadge } from './follow-button';

type Props = { username: string; name: string; counts: ProfileCounts };

/**
 * A profile's counts, Follow button and "Follows you" (docs/adr/0023). The cached HTML holds the
 * counts only, the same for everyone; the rest is decided here, in the browser, from the session.
 */
export function ProfileFollowBar(props: Props) {
  return (
    <QueryProvider>
      {/* The key: another profile gets its own button state, never this one's. */}
      <Bar key={props.username} {...props} />
    </QueryProvider>
  );
}

function Bar({ username, name, counts }: Props) {
  const session = useSession();
  const viewer = useFollowStates([[username]])(username);
  const { shown, error, toggle } = useFollow(username, viewer, counts);
  const isOwner = session.status === 'authenticated' && session.user.username === username;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Counts username={username} counts={shown} />
        {viewer.status === 'anonymous' && (
          <Link
            href={`/login?next=${encodeURIComponent(`/u/${username}`)}`}
            className="text-sm font-medium text-accent hover:underline"
          >
            Sign in to follow
          </Link>
        )}
        {session.status === 'authenticated' && !isOwner && (
          <FollowButton
            name={name}
            following={shown.following}
            disabled={viewer.status !== 'ready'}
            onClick={toggle}
          />
        )}
        {shown.followsMe && <FollowsYouBadge />}
      </div>
      <FollowError message={error} />
    </div>
  );
}

/** "N followers · M following · K posts"; a count the API didn't send is left out. */
function Counts({ username, counts }: { username: string; counts: ProfileCounts }) {
  const { followerCount, followingCount, postCount } = counts;
  const items: { key: string; node: ReactNode }[] = [];
  if (followerCount !== undefined) {
    items.push({
      key: 'followers',
      node: (
        <Link href={`/u/${username}/followers`} className="hover:text-ink hover:underline">
          <Count value={followerCount} /> {followerCount === 1 ? 'follower' : 'followers'}
        </Link>
      ),
    });
  }
  if (followingCount !== undefined) {
    items.push({
      key: 'following',
      node: (
        <Link href={`/u/${username}/following`} className="hover:text-ink hover:underline">
          <Count value={followingCount} /> following
        </Link>
      ),
    });
  }
  if (postCount !== undefined) {
    items.push({
      key: 'posts',
      node: (
        <>
          <Count value={postCount} /> {postCount === 1 ? 'post' : 'posts'}
        </>
      ),
    });
  }
  if (items.length === 0) return null;
  return (
    <p className="text-sm text-muted">
      {items.map((item, index) => (
        <span key={item.key}>
          {index > 0 && ' · '}
          {item.node}
        </span>
      ))}
    </p>
  );
}

function Count({ value }: { value: number }) {
  return <span className="font-medium text-ink">{value}</span>;
}
