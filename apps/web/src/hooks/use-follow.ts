'use client';

import { useQueryClient } from '@tanstack/react-query';
import {
  afterFollowChange,
  followStateKeys,
  type FollowViewer,
  keyHoldsUser,
  overlayFollowState,
  type ProfileCounts,
  setFollow,
  type ShownFollow,
} from '@/lib/follows-api';
import { toggleErrorMessage, type ToggleMessages } from '@/lib/toggle-state';
import { useSession } from './use-session';
import { useToggle } from './use-toggle';

const MESSAGES: ToggleMessages = {
  things: 'follows',
  gone: 'This developer no longer exists.',
  failed: 'Your change could not be saved. Please try again.',
};

const NO_COUNTS: ProfileCounts = {};

/**
 * One user as the viewer sees them, and the follow toggle (hooks/use-toggle.ts, one queue per
 * user). The follower count moves with the click, so a profile's counts and its button must
 * share one call of this hook.
 */
export function useFollow(
  username: string,
  viewer: FollowViewer,
  cached: ProfileCounts = NO_COUNTS,
): { shown: ShownFollow; error: string | undefined; toggle: () => void } {
  const queryClient = useQueryClient();
  const session = useSession();
  const me = session.status === 'authenticated' ? session.user : { id: '', username: '' };
  const known = overlayFollowState(cached, viewer);

  const { shown, error, toggle } = useToggle({
    scope: `follow:${username}`,
    cached: { on: known.following, count: known.followerCount ?? 0 },
    statesKey: followStateKeys.all(me.id),
    holds: (key) => keyHoldsUser(key, username),
    send: (following) => setFollow(username, following),
    onAnswer: (result) => afterFollowChange(queryClient, me, username, result),
    errorMessage: (caught) => toggleErrorMessage(caught, MESSAGES),
  });

  return {
    shown: {
      ...known,
      following: shown.on,
      followerCount: known.followerCount === undefined ? undefined : shown.count,
    },
    error,
    toggle,
  };
}
