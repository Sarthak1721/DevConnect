'use client';

import type { FollowUser } from '@devconnect/shared';
import Link from 'next/link';
import { useId } from 'react';
import { FollowButton, FollowError, FollowsYouBadge } from '@/components/follows/follow-button';
import { Avatar } from '@/components/ui/avatar';
import { useFollow } from '@/hooks/use-follow';
import { useSession } from '@/hooks/use-session';
import type { FollowViewer } from '@/lib/follows-api';

/** One person in a list: the follow lists, and the people found by a search (with their skills). */
export function PersonRow({
  user,
  viewer,
  skills = [],
}: {
  user: FollowUser;
  viewer: FollowViewer;
  skills?: readonly string[];
}) {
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
                className="min-w-0 font-medium break-words hover:underline"
              >
                {user.name} <span className="font-mono text-sm text-muted">@{user.username}</span>
              </Link>
              {shown.followsMe && <FollowsYouBadge />}
            </div>
            {user.headline && <p className="text-sm break-words text-muted">{user.headline}</p>}
            {skills.length > 0 && (
              <p className="text-sm break-words">
                <span className="sr-only">Skills: </span>
                {skills.join(' · ')}
              </p>
            )}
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
