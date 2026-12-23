'use client';

import type { PostState } from '@devconnect/shared';
import { fetchPostStates, postStateKeys, type Viewer } from '@/lib/post-states-api';
import { type StatesSource, useViewerStates } from './use-viewer-states';

const POST_STATES: StatesSource<PostState> = {
  key: postStateKeys.page,
  fetch: fetchPostStates,
  nameOf: (state) => state.postId,
};

/** Likes and live counts of the posts on screen, one request per group of ids. */
export function usePostStates(groups: readonly (readonly string[])[]): (postId: string) => Viewer {
  return useViewerStates(POST_STATES, groups);
}
