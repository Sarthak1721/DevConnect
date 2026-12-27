'use client';

import type { FollowUser } from '@devconnect/shared';
import Link from 'next/link';
import { type Ref, useId } from 'react';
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
  articleRef,
}: {
  user: FollowUser;
  viewer: FollowViewer;
  skills?: readonly string[];
  articleRef?: Ref<HTMLElement>;
}) {
  const headingId = useId();
  const session = useSession();
  const { shown, error, toggle } = useFollow(user.username, viewer);
  const canFollow = session.status === 'authenticated' && session.user.username !== user.username;

  return (
    <article ref={articleRef} tabIndex={-1} aria-labelledby={headingId} className="rounded-md py-3">
      <div className="flex items-center gap-4">
        <Avatar person={user} size={52} />
        <div className="min-w-0 flex-1 leading-[1.35] wrap-anywhere">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <Link
              id={headingId}
              href={`/u/${user.username}`}
              className="min-w-0 rounded-md hover:underline"
            >
              <b>{user.name}</b> <span className="text-small text-muted">@{user.username}</span>
            </Link>
            {shown.followsMe && <FollowsYouBadge />}
          </div>
          {user.headline && <p className="text-muted">{user.headline}</p>}
          {skills.length > 0 && (
            <p className="text-small text-muted">
              <span className="sr-only">Skills: </span>
              {skills.join(', ')}
            </p>
          )}
        </div>
        {canFollow && (
          <FollowButton
            name={user.name}
            following={shown.following}
            disabled={viewer.status !== 'ready'}
            size="small"
            onClick={toggle}
          />
        )}
      </div>
      <FollowError message={error} />
    </article>
  );
}
