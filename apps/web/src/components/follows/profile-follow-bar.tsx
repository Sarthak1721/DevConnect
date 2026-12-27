'use client';

import Link from 'next/link';
import { createContext, type ReactNode, useContext } from 'react';
import { QueryProvider } from '@/components/providers/query-provider';
import { OwnerEditLink } from '@/components/public-profile/owner-edit-link';
import { ButtonLink } from '@/components/ui/button';
import { useFollow } from '@/hooks/use-follow';
import { useFollowStates } from '@/hooks/use-follow-states';
import { useSession } from '@/hooks/use-session';
import type { FollowViewer, ProfileCounts } from '@/lib/follows-api';
import { formatNumber } from '@/lib/format-number';
import { FollowButton, FollowError, FollowsYouBadge } from './follow-button';

type Follow = ReturnType<typeof useFollow> & {
  username: string;
  name: string;
  viewer: FollowViewer;
};

const FollowContext = createContext<Follow | null>(null);

function useProfileFollow(): Follow {
  const follow = useContext(FollowContext);
  if (follow === null) throw new Error('Only inside <ProfileFollow>.');
  return follow;
}

/**
 * Around a profile's header (docs/adr/0023). The counts stand among the facts and the button at the side, but
 * they belong together: the number of followers moves with the click. So both read one state, from here.
 *
 * The cached HTML holds the counts only, the same for everyone; the rest is decided in the browser, from the
 * session.
 */
export function ProfileFollow(props: {
  username: string;
  name: string;
  counts: ProfileCounts;
  children: ReactNode;
}) {
  return (
    <QueryProvider>
      {/* The key: another profile gets its own button state, never this one's. */}
      <FollowState key={props.username} {...props} />
    </QueryProvider>
  );
}

function FollowState({ username, name, counts, children }: Parameters<typeof ProfileFollow>[0]) {
  const viewer = useFollowStates([[username]])(username);
  const follow = useFollow(username, viewer, counts);
  return <FollowContext value={{ ...follow, username, name, viewer }}>{children}</FollowContext>;
}

/** Equally wide, or the name beside them loses room when one takes another's place, and maybe needs a second line. */
const MEMBER_BUTTON = 'min-w-34';

/**
 * Follow, Unfollow, "Sign in to follow", or "Edit profile" for the owner. `children` stands beside it.
 *
 * Until the session is known, CSS shows the version that the hint cookie promises (lib/start-script.ts), so the
 * button beside it doesn't move.
 */
export function FollowControls({ children }: { children: ReactNode }) {
  const session = useSession();
  const { username, name, viewer, shown, error, toggle } = useProfileFollow();
  const loading = session.status === 'loading';
  const isOwner = session.status === 'authenticated' && session.user.username === username;

  return (
    // From 788 to 1,219 px there is no room beside the text: below it, and not below the circle (164 px).
    <div className="flex flex-col gap-2.5 min-[49.25rem]:max-[76.1875rem]:ml-41 print:hidden">
      <div className="flex flex-wrap items-center gap-2">
        {(loading || session.status === 'anonymous') && (
          <ButtonLink
            href={`/login?next=${encodeURIComponent(`/u/${username}`)}`}
            variant="primary"
            className={loading ? 'signed-in:hidden!' : ''}
          >
            Sign in to follow
          </ButtonLink>
        )}
        {(loading || (session.status === 'authenticated' && !isOwner)) && (
          <FollowButton
            name={name}
            following={shown.following}
            disabled={viewer.status !== 'ready'}
            onClick={toggle}
            className={`${MEMBER_BUTTON} ${loading ? 'hidden! signed-in:inline-flex!' : ''}`}
          />
        )}
        {isOwner && <OwnerEditLink className={MEMBER_BUTTON} />}
        {children}
      </div>
      {shown.followsMe && (
        <p>
          <FollowsYouBadge />
        </p>
      )}
      <FollowError message={error} />
    </div>
  );
}

/** "4 followers", "3 following", "12 posts", each an <li>; a count the API didn't send is left out. */
export function FollowCounts() {
  const { username, shown } = useProfileFollow();
  const { followerCount, followingCount, postCount } = shown;
  return (
    <>
      {followerCount !== undefined && (
        <li className="print:hidden">
          <Link href={`/u/${username}/followers`} className="rounded-md hover:underline">
            {formatNumber(followerCount)} {followerCount === 1 ? 'follower' : 'followers'}
          </Link>
        </li>
      )}
      {followingCount !== undefined && (
        <li className="print:hidden">
          <Link href={`/u/${username}/following`} className="rounded-md hover:underline">
            {formatNumber(followingCount)} following
          </Link>
        </li>
      )}
      {postCount !== undefined && (
        <li className="print:hidden">
          {formatNumber(postCount)} {postCount === 1 ? 'post' : 'posts'}
        </li>
      )}
    </>
  );
}
