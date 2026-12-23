'use client';

import type { LikeResult, Post, PostState } from '@devconnect/shared';
import { type Query, useMutation, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useRef, useState } from 'react';
import { useSession } from '@/hooks/use-session';
import {
  clickLike,
  IDLE,
  type LikeCounts,
  type LikeLocal,
  likeErrorMessage,
  settleLike,
  shownLike,
} from '@/lib/like-state';
import {
  applyLikeResult,
  idsOfKey,
  overlayPostState,
  postStateKeys,
  setLike,
  type Viewer,
} from '@/lib/post-states-api';

const CONTROL =
  'inline-flex items-center gap-1.5 rounded-md border border-line px-2.5 py-1 text-sm font-medium hover:bg-surface focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60';

function likesLabel(count: number): string {
  return `${count} ${count === 1 ? 'like' : 'likes'}`;
}

/**
 * The Like control of a post card (docs/adr/0021). Decided in the browser from the session, so
 * the cached HTML is the same for everyone: on the server and while the session or the viewer's
 * state loads, it's a disabled button with the cached count; signed out, a link to sign in.
 */
export function LikeButton({ post, viewer }: { post: Post; viewer: Viewer }) {
  const pathname = usePathname();
  const shown = overlayPostState(post, viewer);

  if (viewer.status === 'anonymous') {
    return (
      <Link
        href={`/login?next=${encodeURIComponent(pathname)}`}
        className={CONTROL}
        aria-label={`Sign in to like this post (${likesLabel(shown.likeCount)})`}
      >
        <span aria-hidden="true">♡</span> {shown.likeCount}
      </Link>
    );
  }
  if (viewer.status === 'loading') {
    return (
      <button type="button" disabled aria-pressed={false} className={CONTROL}>
        <span aria-hidden="true">♡</span> {shown.likeCount}
        <span className="sr-only"> {shown.likeCount === 1 ? 'like' : 'likes'}</span>
      </button>
    );
  }
  return <ActiveLikeButton postId={post.id} cached={shown} />;
}

/**
 * The working button. One mutation scope per post (like:<postId>): TanStack Query runs one post's
 * requests one after another, in click order, and each is idempotent (PUT or DELETE), so the end
 * state is the last click's. The state logic is in lib/like-state.ts.
 */
function ActiveLikeButton({ postId, cached }: { postId: string; cached: LikeCounts }) {
  const queryClient = useQueryClient();
  const session = useSession();
  const userId = session.status === 'authenticated' ? session.user.id : '';
  const [local, setLocal] = useState<LikeLocal>(IDLE);
  // The latest local state for event handlers and callbacks, which may run between renders
  // (two clicks in a row, an answer arriving).
  const latest = useRef<LikeLocal>(IDLE);

  function update(next: LikeLocal) {
    latest.current = next;
    setLocal(next);
  }

  /** The post-state queries that hold this post (one per page it appears on). */
  const holdsPost = (query: Query) => idsOfKey(query.queryKey).includes(postId);

  const mutation = useMutation({
    scope: { id: `like:${postId}` },
    mutationFn: (liked: boolean) => setLike(postId, liked),
    // TanStack's optimistic-update recipe: stop refetches in flight, so an answer that left the
    // API before this like can't overwrite it in the cache.
    onMutate: () =>
      queryClient.cancelQueries({ queryKey: postStateKeys.all(userId), predicate: holdsPost }),
    // On the mutation itself, not mutate()'s callbacks: these still run if the card unmounts
    // mid-request (a navigation), so the cache never misses an answer.
    onSuccess: (result: LikeResult) => {
      queryClient.setQueriesData<PostState[]>(
        { queryKey: postStateKeys.all(userId), predicate: holdsPost },
        (states) => states && applyLikeResult(states, postId, result),
      );
    },
    onSettled: (_result, error) => {
      update(settleLike(latest.current, error ? likeErrorMessage(error) : undefined));
    },
  });

  const shown = shownLike(local, cached);

  function onClick() {
    const { local: next, target } = clickLike(latest.current, cached);
    update(next);
    mutation.mutate(target.liked);
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button
        type="button"
        aria-pressed={shown.liked}
        onClick={onClick}
        className={`${CONTROL} ${shown.liked ? 'border-accent text-accent' : ''}`}
      >
        <span aria-hidden="true">{shown.liked ? '♥' : '♡'}</span> Like
        <span className="text-muted">
          {shown.likeCount}
          <span className="sr-only"> {shown.likeCount === 1 ? 'like' : 'likes'}</span>
        </span>
      </button>
      {local.error && (
        <span role="alert" className="text-sm text-danger">
          {local.error}
        </span>
      )}
    </span>
  );
}
