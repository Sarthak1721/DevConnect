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
