'use client';

import { type Comment, commentContentSchema } from '@devconnect/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { useSession } from '@/hooks/use-session';
import { refreshComments } from '@/lib/actions/refresh-comments';
import { ApiRequestError } from '@/lib/api-client';
import {
  appendReply,
  bumpReplyCount,
  commentKeys,
  type CommentListData,
  prependComment,
  removeComment,
} from '@/lib/comments-api';
import { matchApiDetails } from '@/lib/form-errors';
import { postStateKeys } from '@/lib/post-states-api';
import { getAccessToken } from '@/lib/session';

/**
 * After the viewer's own comment, reply or delete, three caches catch up, in this order:
 *
 *  1. This tab's comment lists (TanStack Query): a new comment on top of the first page; a reply
 *     at the end of its comment's replies when they're all loaded (else the caller keeps it aside,
 *     see mergeOwnReplies), with the parent's replyCount + 1; a deleted comment removed with its
 *     replies. `initialData` only fills an empty cache, so without this a list loaded earlier
 *     would never show the change.
 *  2. The viewer's post-state queries refetch: the post's commentCount is fresh at once.
 *  3. The server's cached first page, through the refreshComments Server Action, so a reload
 *     shows the change too. Its failure undoes nothing: the page catches up within a minute.
 */
export function useCommentActions(postId: string) {
  const queryClient = useQueryClient();
  const session = useSession();
  const userId = session.status === 'authenticated' ? session.user.id : null;

  const catchUp = useCallback(async () => {
    if (userId !== null) {
      await queryClient.invalidateQueries({ queryKey: postStateKeys.all(userId) });
    }
    return refreshComments(getAccessToken(), postId).catch(() => false);
  }, [queryClient, userId, postId]);

  const updateList = useCallback(
    (key: readonly unknown[], change: (data: CommentListData) => CommentListData) => {
      queryClient.setQueryData<CommentListData>(key, (data) => data && change(data));
    },
    [queryClient],
  );

  /**
   * Puts the viewer's new comment in the caches. For a reply, returns whether it went into the
   * loaded replies (false: pages are still unloaded, or none were loaded yet; show it aside).
   */
  const afterCreate = useCallback(
    (comment: Comment): boolean => {
      let placed = true;
      if (comment.parentId === null) {
        updateList(commentKeys.list(postId), (data) => prependComment(data, comment));
      } else {
        const parentId = comment.parentId;
        const repliesKey = commentKeys.replies(postId, parentId);
        const replies = queryClient.getQueryData<CommentListData>(repliesKey);
        const appended = replies ? appendReply(replies, comment) : undefined;
        placed = appended !== undefined && appended !== replies;
        if (placed && appended) queryClient.setQueryData(repliesKey, appended);
        updateList(commentKeys.list(postId), (data) => bumpReplyCount(data, parentId, 1));
      }
      void catchUp();
      return placed;
    },
    [queryClient, updateList, postId, catchUp],
  );

  /** Removes a deleted comment (and, for a top-level one, its replies) from the caches. */
  const afterDelete = useCallback(
    async (comment: Comment) => {
      if (comment.parentId === null) {
        updateList(commentKeys.list(postId), (data) => removeComment(data, comment.id));
        queryClient.removeQueries({ queryKey: commentKeys.replies(postId, comment.id) });
      } else {
        const parentId = comment.parentId;
        updateList(commentKeys.replies(postId, parentId), (data) =>
          removeComment(data, comment.id),
        );
        updateList(commentKeys.list(postId), (data) => bumpReplyCount(data, parentId, -1));
      }
      await catchUp();
    },
    [queryClient, updateList, postId, catchUp],
  );

  return { afterCreate, afterDelete };
}

/** The composer's own check, with the API's rules (shared schema). */
export function commentProblem(content: string): string | undefined {
  return commentContentSchema.safeParse(content).error?.issues[0]?.message;
}

/** What to tell the viewer when the API refused a comment or a delete. */
export function commentErrorMessage(error: unknown): string {
  if (!(error instanceof ApiRequestError)) return 'Something went wrong. Please try again.';
  const [field] = matchApiDetails(
    error.details,
    (path): path is 'content' | 'parentId' => path === 'content' || path === 'parentId',
  );
  if (field) return field.message;
  if (error.code === 'RATE_LIMITED') {
    const minutes = Math.max(1, Math.ceil((error.retryAfterSeconds ?? 60) / 60));
    return `Too many comments. Please try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`;
  }
  if (error.status === 404) return 'This post or comment no longer exists. Reload the page.';
  return error.message;
}
