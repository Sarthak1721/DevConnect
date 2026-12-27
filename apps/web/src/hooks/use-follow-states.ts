'use client';

import type { FollowState } from '@devconnect/shared';
import { fetchFollowStates, followStateKeys, type FollowViewer } from '@/lib/follows-api';
import { type StatesSource, useViewerStates } from './use-viewer-states';

const FOLLOW_STATES: StatesSource<FollowState> = {
  key: followStateKeys.page,
  fetch: fetchFollowStates,
  nameOf: (state) => state.username,
};

/** Who follows whom, and live counts, for the users on screen: one request per group of names. */
export function useFollowStates(
  groups: readonly (readonly string[])[],
): (username: string) => FollowViewer {
  return useViewerStates(FOLLOW_STATES, groups);
}

/**
 * The pages of a list whose people can be shown. A row's button and "Follows you" come from a second request;
 * shown before it, the row would grow when they arrive, and the next one would move under somebody's finger.
 */
export function pagesWithStates<TPage>(
  pages: readonly TPage[],
  usernamesOf: (page: TPage) => readonly string[],
  viewerOf: (username: string) => FollowViewer,
): TPage[] {
  return pages.filter((page) =>
    usernamesOf(page).every((username) => viewerOf(username).status !== 'loading'),
  );
}
