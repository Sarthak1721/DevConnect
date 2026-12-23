'use client';

import type { Comment } from '@devconnect/shared';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useRef } from 'react';
import { commentKeys, fetchRepliesPage, flatten, mergeOwnReplies } from '@/lib/comments-api';
import { CommentItem } from './comment-item';
import { useCommentsContext } from './comments-context';
import { useFocusAfterDelete } from './use-focus-after-delete';

/**
 * A top-level comment's replies, oldest first (a conversation reads top to bottom), loaded from
 * the API when opened, 20 at a time with "More replies". The viewer's own new replies that the
 * loaded pages don't hold yet are shown below, until paging reaches them (mergeOwnReplies).
 */
export function ReplyList({
  parent,
  ownReplies,
  onOwnReplyDeleted,
}: {
  parent: Comment;
  ownReplies: readonly Comment[];
  onOwnReplyDeleted: (id: string) => void;
}) {
  const { postId } = useCommentsContext();
  const listRef = useRef<HTMLDivElement>(null);
  const query = useInfiniteQuery({
    queryKey: commentKeys.replies(postId, parent.id),
    queryFn: ({ pageParam, signal }) => fetchRepliesPage(parent.id, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
  });

  const loaded = flatten(query.data);
  const aside = mergeOwnReplies(loaded, ownReplies);
  const focus = useFocusAfterDelete(
    [...loaded, ...aside].map((reply) => reply.id),
    listRef,
  );

  function onDeleted(reply: Comment) {
    focus.beforeRemoval(reply.id);
    onOwnReplyDeleted(reply.id);
  }

  return (
    <div
      ref={listRef}
      tabIndex={-1}
      aria-label={`Replies to ${parent.author.name}`}
      role="region"
      className="space-y-3 border-l-2 border-line pl-4 focus-visible:outline-2 focus-visible:outline-accent"
    >
      {query.isPending && (
        <p role="status" className="text-sm text-muted">
          Loading replies…
        </p>
      )}
      {query.isError && (
        <p role="alert" className="text-sm text-danger">
          Replies couldn&apos;t be loaded.{' '}
          <button type="button" onClick={() => void query.refetch()} className="underline">
            Try again
          </button>
        </p>
      )}
      {loaded.length > 0 && (
        <ul className="space-y-3">
          {loaded.map((reply) => (
            <li key={reply.id}>
              <CommentItem
                comment={reply}
                articleRef={focus.register(reply.id)}
                onDeleted={onDeleted}
              />
            </li>
          ))}
        </ul>
      )}
      {query.hasNextPage && (
        <button
          type="button"
          onClick={() => void query.fetchNextPage()}
          disabled={query.isFetchingNextPage}
          className="rounded-md border border-line px-3 py-1 text-sm font-medium hover:bg-surface focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60"
        >
          {query.isFetchingNextPage ? 'Loading…' : 'More replies'}
        </button>
      )}
      {query.isFetchNextPageError && (
        <p role="alert" className="text-sm text-danger">
          More replies couldn&apos;t be loaded. Please try again.
        </p>
      )}
      {aside.length > 0 && (
        <ul className="space-y-3" aria-label="Your new replies">
          {aside.map((reply) => (
            <li key={reply.id}>
              <CommentItem
                comment={reply}
                ownReply
                articleRef={focus.register(reply.id)}
                onDeleted={onDeleted}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
