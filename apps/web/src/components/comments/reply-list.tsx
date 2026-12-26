'use client';

import type { Comment } from '@devconnect/shared';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Failure } from '@/components/ui/failure';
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
      className="rounded-md"
    >
      {query.isPending && (
        <p role="status" className="pb-4 text-small text-muted">
          Loading replies…
        </p>
      )}
      {query.isError && (
        <div className="pb-4">
          <Failure message="Replies couldn't be loaded." onRetry={() => void query.refetch()} />
        </div>
      )}
      {loaded.length > 0 && (
        <ul>
          {loaded.map((reply, index) => (
            <li key={reply.id}>
              <CommentItem
                comment={reply}
                last={index === loaded.length - 1 && aside.length === 0}
                articleRef={focus.register(reply.id)}
                onDeleted={onDeleted}
              />
            </li>
          ))}
        </ul>
      )}
      {query.hasNextPage && (
        <Button
          size="small"
          className="mb-4"
          onClick={() => void query.fetchNextPage()}
          disabled={query.isFetchingNextPage}
        >
          {query.isFetchingNextPage ? 'Loading…' : 'More replies'}
        </Button>
      )}
      {query.isFetchNextPageError && (
        <p role="alert" className="pb-4 text-danger">
          More replies couldn&apos;t be loaded. Please try again.
        </p>
      )}
      {aside.length > 0 && (
        <ul aria-label="Your new replies">
          {aside.map((reply, index) => (
            <li key={reply.id}>
              <CommentItem
                comment={reply}
                last={index === aside.length - 1}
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
