'use client';

import type { Comment, CommentPage } from '@devconnect/shared';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { QueryProvider } from '@/components/providers/query-provider';
import { Avatar } from '@/components/ui/avatar';
import { Button, ButtonLink } from '@/components/ui/button';
import { LineItem } from '@/components/ui/line-item';
import { VisitorOnly } from '@/components/ui/visitor-only';
import { useListFocus } from '@/hooks/use-list-focus';
import { usePostStates } from '@/hooks/use-post-states';
import { useSession } from '@/hooks/use-session';
import { commentKeys, fetchCommentsPage, flatten } from '@/lib/comments-api';
import { formatNumber } from '@/lib/format-number';
import { hueOf } from '@/lib/hues';
import { CommentComposer } from './comment-composer';
import { CommentItem } from './comment-item';
import { CommentsContext, type CommentsContextValue } from './comments-context';
import { COMMENTS_FRAME } from './comments-frame';
import { useCommentActions } from './use-comment-actions';

type Props = {
  postId: string;
  postAuthor: string;
  /** The cached post's comment count (replies included); live for a signed-in viewer. */
  commentCount: number;
  initialPage: CommentPage;
};

/**
 * The Comments section of /p/<id> (docs/adr/0022). The first page of top-level comments arrives
 * rendered by the server from the remote cache and becomes the query's initialData; "Load more
 * comments" asks the API. The composer, Reply and Delete are decided in the browser from the
 * session, so the cached HTML is the same for everyone.
 */
export function CommentsSection(props: Props) {
  return (
    <QueryProvider>
      <CommentsThread {...props} />
    </QueryProvider>
  );
}

function CommentsThread({ postId, postAuthor, commentCount, initialPage }: Props) {
  const session = useSession();
  const headingId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [announcement, setAnnouncement] = useState('');
  const { afterCreate } = useCommentActions(postId);

  const viewerOf = usePostStates([[postId]]);
  const viewer = viewerOf(postId);
  const count =
    viewer.status === 'ready' && viewer.state ? viewer.state.commentCount : commentCount;

  const query = useInfiniteQuery({
    queryKey: commentKeys.list(postId),
    queryFn: ({ pageParam, signal }) => fetchCommentsPage(postId, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    // Only used when this list isn't cached in this tab yet (see use-comment-actions.ts).
    initialData: { pages: [initialPage], pageParams: [null] },
  });
  const comments = flatten(query.data);
  const focus = useListFocus(
    comments.map((comment) => comment.id),
    headingRef,
  );

  const announce = useCallback((message: string) => {
    // Cleared first, so the same message twice in a row is announced twice.
    setAnnouncement('');
    requestAnimationFrame(() => setAnnouncement(message));
  }, []);

  // "3 comments" leads to #comments. The first time, this section can arrive after the browser has looked for it.
  // Once: effects run again when a kept page is shown after Back, which has its own place to return to.
  const sectionRef = useRef<HTMLElement>(null);
  const arrived = useRef(false);
  useEffect(() => {
    if (arrived.current) return;
    arrived.current = true;
    if (window.location.hash === '#comments') sectionRef.current?.scrollIntoView();
  }, []);

  const context = useMemo<CommentsContextValue>(
    () => ({ postId, postAuthor, announce }),
    [postId, postAuthor, announce],
  );

  function onPosted(comment: Comment) {
    afterCreate(comment);
    announce('Comment posted.');
  }

  return (
    <CommentsContext value={context}>
      <section
        ref={sectionRef}
        id="comments"
        aria-labelledby={headingId}
        className={`scroll-mt-8 ${COMMENTS_FRAME}`}
      >
        <h2 id={headingId} ref={headingRef} tabIndex={-1} className="mb-5 text-heading">
          {count === 0
            ? 'Comments'
            : `${formatNumber(count)} ${count === 1 ? 'comment' : 'comments'}`}
        </h2>

        {session.status === 'authenticated' && (
          <LineItem
            as="div"
            hue={hueOf(session.user.username)}
            size="comment"
            last={comments.length === 0}
            node={<Avatar person={session.user} />}
          >
            <CommentComposer
              postId={postId}
              label="Write a comment"
              submitLabel="Comment"
              onPosted={onPosted}
            />
          </LineItem>
        )}
        {session.status === 'loading' && (
          // The form's place, for members only (the hint cookie, lib/start-script.ts): without it the form pushes
          // the comments down when it arrives. The heights are the form's: two rows of buttons, or one.
          <LineItem
            as="div"
            hue={null}
            size="comment"
            last={comments.length === 0}
            className="hidden signed-in:grid"
            node={<span className="block size-(--node) rounded-full bg-line" />}
          >
            <div className="h-49.5 min-[23rem]:h-38 sm:h-36.5" />
          </LineItem>
        )}
        <VisitorOnly>
          <p className="mb-5">
            <ButtonLink href={`/login?next=${encodeURIComponent(`/p/${postId}`)}`} size="small">
              Sign in to comment
            </ButtonLink>
          </p>
        </VisitorOnly>

        <p aria-live="polite" className="sr-only">
          {announcement}
        </p>

        {comments.length === 0 ? (
          // For members in line with the form's text.
          <p className="text-muted signed-in:pl-[54px]">No comments yet.</p>
        ) : (
          <ul>
            {comments.map((comment, index) => (
              <li key={comment.id}>
                <CommentItem
                  comment={comment}
                  last={index === comments.length - 1}
                  articleRef={focus.register(comment.id)}
                  onDeleted={(deleted) => focus.beforeRemoval(deleted.id)}
                />
              </li>
            ))}
          </ul>
        )}

        {query.hasNextPage && (
          <Button
            onClick={() => focus.loadMore(query.fetchNextPage)}
            disabled={query.isFetchingNextPage}
          >
            {query.isFetchingNextPage ? 'Loading…' : 'Load more comments'}
          </Button>
        )}
        {query.isFetchNextPageError && (
          <p role="alert" className="mt-3 text-danger">
            More comments couldn&apos;t be loaded. Please try again.
          </p>
        )}
      </section>
    </CommentsContext>
  );
}
