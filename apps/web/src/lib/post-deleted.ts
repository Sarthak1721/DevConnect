import type { ArrivalNotice } from './arrival-notice';

/**
 * Deleting a post on its own page (/p/<id>) sends the author to /u/<me>?deleted=1: the post page
 * can't confirm the delete itself, because the Server Action that expires its cache re-renders it
 * as "not found". The profile then shows this message (PostDeletedNotice).
 */
export const POST_DELETED_PARAM = 'deleted';

export const POST_DELETED_NOTICES = {
  '1': { tone: 'status', text: 'Post deleted.' },
} as const satisfies Record<'1', ArrivalNotice>;

/** Where the author goes after deleting on /p/<id>. */
export function afterDeletePath(username: string): string {
  return `/u/${encodeURIComponent(username)}?${POST_DELETED_PARAM}=1`;
}
