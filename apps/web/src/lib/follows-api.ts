import {
  type FollowResult,
  followResultSchema,
  type FollowState,
  followStateSchema,
  type FollowUserPage,
  followUserSchema,
  listMetaSchema,
} from '@devconnect/shared';
import type { QueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiFetch, apiFetchWithMeta } from './api-client';
import { refreshFeedAfterFollow } from './feed-api';
import type { ViewerState } from './viewer-state';

/**
 * The browser's calls to the follow endpoints (docs/adr/0023), their TanStack Query keys, and the
 * functions that keep the cache right after the viewer's own change.
 *
 * Follow states are private data (['me', userId, …]); the lists are public. Usernames are always
 * lower case here: they come from the API or from a canonical /u/<username> address.
 */
export type FollowListKind = 'followers' | 'following';

export const followStateKeys = {
  all: (userId: string) => ['me', userId, 'follow-states'] as const,
  page: (userId: string, usernames: readonly string[]) =>
    ['me', userId, 'follow-states', usernames.join(',')] as const,
};

export const followListKeys = {
  list: (kind: FollowListKind, username: string) => ['follows', kind, username] as const,
};

/** Whether a follow-states query asked about this user, read back from its key. */
export function keyHoldsUser(key: readonly unknown[], username: string): boolean {
  const joined = key[3];
  return typeof joined === 'string' && joined.split(',').includes(username);
}

export function fetchFollowStates(
  usernames: readonly string[],
  signal?: AbortSignal,
): Promise<FollowState[]> {
  return apiFetch(`/users/me/follow-states?usernames=${usernames.join(',')}`, {
    auth: true,
    schema: z.array(followStateSchema),
    signal,
  });
}

/** PUT (follow) or DELETE (unfollow): both idempotent, both answer the user's new count. */
export function setFollow(username: string, following: boolean): Promise<FollowResult> {
  return apiFetch(`/users/${encodeURIComponent(username)}/follow`, {
    method: following ? 'PUT' : 'DELETE',
    auth: true,
    schema: followResultSchema,
  });
}

export async function fetchFollowPage(
  kind: FollowListKind,
  username: string,
  cursor: string | null,
  signal?: AbortSignal,
): Promise<FollowUserPage> {
  const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
  const { data, meta } = await apiFetchWithMeta(
    `/users/${encodeURIComponent(username)}/${kind}${query}`,
    { schema: z.array(followUserSchema), metaSchema: listMetaSchema, signal },
  );
  return { users: data, nextCursor: meta.nextCursor };
}

// ---------------------------------------------------------------------------------------------
// What the viewer sees
// ---------------------------------------------------------------------------------------------

export type FollowViewer = ViewerState<FollowState>;

/** undefined: not known (the previous API, during a release). Shown as nothing, never as 0. */
export type ProfileCounts = {
  followerCount?: number | undefined;
  followingCount?: number | undefined;
  postCount?: number | undefined;
};

export type ShownFollow = ProfileCounts & { following: boolean; followsMe: boolean };

/** The viewer's state laid over the cached counts: live values win, the cache fills the gaps. */
export function overlayFollowState(cached: ProfileCounts, viewer: FollowViewer): ShownFollow {
  const state = viewer.status === 'ready' ? viewer.state : undefined;
  return {
    following: state?.following ?? false,
    followsMe: state?.followsMe ?? false,
    followerCount: state?.followerCount ?? cached.followerCount,
    followingCount: state?.followingCount ?? cached.followingCount,
    postCount: state?.postCount ?? cached.postCount,
  };
}

// ---------------------------------------------------------------------------------------------
// Cache updates
// ---------------------------------------------------------------------------------------------

/** A follow's answer written into one follow-states list (unchanged if the user isn't in it). */
export function applyFollowResult(
  states: FollowState[],
  username: string,
  result: FollowResult,
): FollowState[] {
  return states.map((state) =>
    state.username === username
      ? { ...state, following: result.following, followerCount: result.followerCount }
      : state,
  );
}

/**
 * After the viewer followed or unfollowed `username`: the API's answer goes into every loaded
 * entry that holds them, and what else the change touched is marked stale.
 *
 * `refetchType: 'none'` marks without fetching now. On the viewer's own Following list an
 * unfollowed row then keeps its place, with a Follow button to undo it, instead of vanishing
 * under the pointer and the keyboard focus; the next visit fetches the list again. The feed has no
 * such buttons, so it has its own rule (refreshFeedAfterFollow).
 */
export function afterFollowChange(
  queryClient: QueryClient,
  viewer: { id: string; username: string },
  username: string,
  result: FollowResult,
): void {
  queryClient.setQueriesData<FollowState[]>(
    {
      queryKey: followStateKeys.all(viewer.id),
      predicate: (query) => keyHoldsUser(query.queryKey, username),
    },
    (states) => states && applyFollowResult(states, username, result),
  );
  for (const queryKey of [
    followListKeys.list('followers', username),
    followListKeys.list('following', viewer.username),
  ]) {
    void queryClient.invalidateQueries({ queryKey, refetchType: 'none' });
  }
  // The viewer's own followingCount moved too. No page shows it next to a Follow button.
  void invalidateOwnFollowState(queryClient, viewer, 'none');
  void refreshFeedAfterFollow(queryClient, viewer.id);
}

/** The entries that hold the viewer themselves: their own counts changed. */
export function invalidateOwnFollowState(
  queryClient: QueryClient,
  viewer: { id: string; username: string },
  refetchType: 'active' | 'none' = 'active',
): Promise<void> {
  return queryClient.invalidateQueries({
    queryKey: followStateKeys.all(viewer.id),
    predicate: (query) => keyHoldsUser(query.queryKey, viewer.username),
    refetchType,
  });
}
