'use client';

import type { Comment } from '@devconnect/shared';
import { type Ref, useRef, useState } from 'react';
import { Byline } from '@/components/posts/byline';
import { PostContent } from '@/components/posts/post-content';
import { Avatar } from '@/components/ui/avatar';
import { actionClass, Button } from '@/components/ui/button';
import { LineItem } from '@/components/ui/line-item';
import { Time } from '@/components/ui/time';
import { useSession } from '@/hooks/use-session';
import { ApiRequestError } from '@/lib/api-client';
import { deleteComment } from '@/lib/comments-api';
import { formatNumber } from '@/lib/format-number';
import { hueOf } from '@/lib/hues';
import { CommentComposer } from './comment-composer';
import { useCommentsContext } from './comments-context';
import { ReplyList } from './reply-list';
import { commentErrorMessage, useCommentActions } from './use-comment-actions';

const ACTION = `${actionClass} min-h-9.5`;

function repliesLabel(count: number): string {
  return `${formatNumber(count)} ${count === 1 ? 'reply' : 'replies'}`;
}

/**
 * One comment or reply, a station on the line of the discussion: an <article> labelled by its author. Reply, Delete and the reply form are
 * decided in the browser from the session (the cached HTML is the same for everyone): Reply on
 * top-level comments for anyone signed in, Delete for the comment's author and the post's author.
 */
export function CommentItem({
  comment,
  articleRef,
  onDeleted,
  ownReply = false,
  last = false,
}: {
  comment: Comment;
  /** The last station of its list: the line fades out. */
  last?: boolean;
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
  const repliesOpen = isTopLevel && showReplies;

  return (
    <article
      ref={articleRef}
      tabIndex={-1}
      aria-labelledby={authorId}
      data-hue={hueOf(comment.author.username)}
      className="rounded-md"
    >
      <LineItem
        as="div"
        hue={hueOf(comment.author.username)}
        size={isTopLevel ? 'comment' : 'reply'}
        last={last && !repliesOpen}
        className={repliesOpen ? '[--bend:5px]' : ''}
        node={<Avatar person={comment.author} />}
      >
        <div className="flex flex-col gap-1">
          <Byline author={comment.author} authorId={authorId} size="comment">
            <span className="text-small text-muted">
              <Time iso={comment.createdAt} />
            </span>
            {ownReply && <span className="text-small text-muted">your reply</span>}
          </Byline>

          <PostContent content={comment.content} size="comment" />

          {confirming ? (
            // Keys: without them React would reuse the action row's buttons for the confirmation (both
            // are a <div> of buttons), so the focused Delete would turn into Cancel and autoFocus
            // would never run.
            <div
              key="confirm"
              role="group"
              aria-label="Confirm delete"
              className="flex flex-wrap items-center gap-2 pt-1"
            >
              <span>
                {isTopLevel && replyCount > 0
                  ? `Delete this comment? Its ${repliesLabel(replyCount)} ${replyCount === 1 ? 'goes' : 'go'} too.`
                  : 'Delete this comment?'}
              </span>
              <Button
                variant="danger"
                size="small"
                onClick={() => void confirmDelete()}
                disabled={busy}
                autoFocus
              >
                {busy ? 'Deleting…' : 'Delete permanently'}
              </Button>
              <Button size="small" onClick={() => setConfirming(false)} disabled={busy}>
                Cancel
              </Button>
            </div>
          ) : (
            <div key="actions" className="-ml-3 flex flex-wrap">
              {isTopLevel && username !== null && !replying && (
                <button
                  ref={replyButtonRef}
                  type="button"
                  onClick={() => setReplying(true)}
                  className={ACTION}
                >
                  Reply
                </button>
              )}
              {isTopLevel && replyCount > 0 && (
                <button
                  type="button"
                  aria-expanded={showReplies}
                  onClick={() => setShowReplies((open) => !open)}
                  className={ACTION}
                >
                  {showReplies ? 'Hide replies' : `View ${repliesLabel(replyCount)}`}
                </button>
              )}
              {canDelete && (
                <button type="button" onClick={() => setConfirming(true)} className={ACTION}>
                  Delete
                </button>
              )}
            </div>
          )}
          {error && (
            <p role="alert" className="text-danger">
              {error}
            </p>
          )}

          {replying && (
            <CommentComposer
              postId={postId}
              parentId={comment.id}
              label={`Reply to ${comment.author.name}`}
              submitLabel="Reply"
              autoFocus
              onPosted={onReplyPosted}
              onCancel={closeReplyForm}
            />
          )}
        </div>
      </LineItem>

      {repliesOpen && (
        <div className="relative pl-9 sm:pl-13.5">
          {/* The comment's line bends and leads to the first reply. */}
          <svg
            aria-hidden="true"
            width="1"
            height="1"
            fill="none"
            strokeWidth="6"
            strokeLinecap="round"
            className="absolute -top-5 left-4.5 overflow-visible stroke-hue"
          >
            <path d="M0 0v14a20 20 0 0 0 20 20h0" className="sm:hidden" />
            <path d="M0 0v14a20 20 0 0 0 20 20h8" className="hidden sm:block" />
          </svg>
          <ReplyList
            parent={comment}
            ownReplies={ownReplies}
            onOwnReplyDeleted={(id) =>
              setOwnReplies((own) => own.filter((reply) => reply.id !== id))
            }
          />
        </div>
      )}
    </article>
  );
}
