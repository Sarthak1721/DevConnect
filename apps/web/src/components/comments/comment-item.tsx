'use client';

import type { Comment } from '@devconnect/shared';
import Link from 'next/link';
import { type Ref, useRef, useState } from 'react';
import { PostContent } from '@/components/posts/post-content';
import { Avatar } from '@/components/ui/avatar';
import { useSession } from '@/hooks/use-session';
import { ApiRequestError } from '@/lib/api-client';
import { deleteComment } from '@/lib/comments-api';
import { formatUtcDateTime } from '@/lib/profile-format';
import { CommentComposer } from './comment-composer';
import { useCommentsContext } from './comments-context';
import { ReplyList } from './reply-list';
import { commentErrorMessage, useCommentActions } from './use-comment-actions';

const BUTTON =
  'rounded-md px-2 py-0.5 text-sm font-medium text-muted hover:bg-surface hover:text-ink focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60';

function repliesLabel(count: number): string {
  return `${count} ${count === 1 ? 'reply' : 'replies'}`;
}

/**
 * One comment or reply: an <article> labelled by its author. Reply, Delete and the reply form are
 * decided in the browser from the session (the cached HTML is the same for everyone): Reply on
 * top-level comments for anyone signed in, Delete for the comment's author and the post's author.
 */
export function CommentItem({
  comment,
  articleRef,
  onDeleted,
  ownReply = false,
}: {
  comment: Comment;
  articleRef?: Ref<HTMLElement>;
  /** Called as soon as the API has deleted it, before the caches drop it (for focus). */
  onDeleted?: (comment: Comment) => void;
  /** The viewer's own reply, shown aside until paging reaches it. */
  ownReply?: boolean;
}) {
  const { postId, postAuthor, announce } = useCommentsContext();
  const session = useSession();
  const { afterCreate, afterDelete } = useCommentActions(postId);
  const username = session.status === 'authenticated' ? session.user.username : null;
  const isTopLevel = comment.parentId === null;
  const canDelete =
    username !== null && (username === comment.author.username || username === postAuthor);

  const replyButtonRef = useRef<HTMLButtonElement>(null);
  const [replying, setReplying] = useState(false);
  const [showReplies, setShowReplies] = useState(false);
  // The viewer's new replies the loaded pages don't hold yet (see mergeOwnReplies).
  const [ownReplies, setOwnReplies] = useState<Comment[]>([]);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const authorId = `comment-${comment.id}-author`;

  function closeReplyForm() {
    setReplying(false);
    // Give focus back to the button that opened the form.
    requestAnimationFrame(() => replyButtonRef.current?.focus());
  }

  function onReplyPosted(reply: Comment) {
    const placed = afterCreate(reply);
    if (!placed) setOwnReplies((own) => [...own, reply]);
    setReplying(false);
    setShowReplies(true);
    announce('Reply posted.');
  }

  async function confirmDelete() {
    setBusy(true);
    setError(undefined);
    try {
      await deleteComment(comment.id);
    } catch (caught) {
      // Already gone (deleted in another tab, or with its parent): what the viewer wanted.
      if (!(caught instanceof ApiRequestError && caught.status === 404)) {
        setError(commentErrorMessage(caught));
        setBusy(false);
        return;
      }
    }
    onDeleted?.(comment);
    announce('Comment deleted.');
    await afterDelete(comment);
  }

  const replyCount = Math.max(comment.replyCount, ownReplies.length);

  return (
    <article
      ref={articleRef}
      tabIndex={-1}
      aria-labelledby={authorId}
      className="space-y-2 rounded-md focus-visible:outline-2 focus-visible:outline-accent"
    >
      <header className="flex items-center gap-2 text-sm">
        <Avatar person={comment.author} size={32} />
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
          <Link
            id={authorId}
            href={`/u/${comment.author.username}`}
            className="min-w-0 font-medium break-words hover:underline"
          >
            {comment.author.name}{' '}
            <span className="font-mono text-muted">@{comment.author.username}</span>
          </Link>
          <time dateTime={comment.createdAt} className="text-muted">
            {formatUtcDateTime(comment.createdAt)}
          </time>
          {ownReply && <span className="text-muted">· your reply</span>}
        </div>
      </header>

      <PostContent content={comment.content} />

      {confirming ? (
        // Keys: without them React would reuse the action row's buttons for the confirmation (both
        // are a <div> of buttons), so the focused Delete would turn into Cancel and autoFocus
        // would never run.
        <div
          key="confirm"
          role="group"
          aria-label="Confirm delete"
          className="flex flex-wrap items-center gap-2"
        >
          <span className="text-sm">
            {isTopLevel && replyCount > 0
              ? `Delete this comment? Its ${repliesLabel(replyCount)} ${replyCount === 1 ? 'goes' : 'go'} too.`
              : 'Delete this comment?'}
          </span>
          <button
            type="button"
            onClick={confirmDelete}
            disabled={busy}
            autoFocus
            className={`${BUTTON} text-danger`}
          >
            {busy ? 'Deleting…' : 'Delete permanently'}
          </button>
          <button
            type="button"
            onClick={() => setConfirming(false)}
            disabled={busy}
            className={BUTTON}
          >
            Cancel
          </button>
        </div>
      ) : (
        <div key="actions" className="flex flex-wrap gap-1">
          {isTopLevel && username !== null && !replying && (
            <button
              ref={replyButtonRef}
              type="button"
              onClick={() => setReplying(true)}
              className={BUTTON}
            >
              Reply
            </button>
          )}
          {isTopLevel && replyCount > 0 && (
            <button
              type="button"
              aria-expanded={showReplies}
              onClick={() => setShowReplies((open) => !open)}
              className={BUTTON}
            >
              {showReplies ? 'Hide replies' : `View ${repliesLabel(replyCount)}`}
            </button>
          )}
          {canDelete && (
            <button type="button" onClick={() => setConfirming(true)} className={BUTTON}>
              Delete
            </button>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}

      {replying && (
        <div className="border-l-2 border-line pl-4">
          <CommentComposer
            postId={postId}
            parentId={comment.id}
            label={`Reply to ${comment.author.name}`}
            submitLabel="Reply"
            autoFocus
            onPosted={onReplyPosted}
            onCancel={closeReplyForm}
          />
        </div>
      )}

      {isTopLevel && showReplies && (
        <ReplyList
          parent={comment}
          ownReplies={ownReplies}
          onOwnReplyDeleted={(id) => setOwnReplies((own) => own.filter((reply) => reply.id !== id))}
        />
      )}
    </article>
  );
}
