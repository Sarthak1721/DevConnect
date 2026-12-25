'use client';

import type { Post, PostState } from '@devconnect/shared';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useSession } from '@/hooks/use-session';
import { useToggle } from '@/hooks/use-toggle';
import { signInHref } from '@/lib/auth';
import {
  applyLikeResult,
  idsOfKey,
  overlayPostState,
  postStateKeys,
  setLike,
  type Viewer,
} from '@/lib/post-states-api';
import { toggleErrorMessage, type ToggleMessages, type ToggleValue } from '@/lib/toggle-state';

const MESSAGES: ToggleMessages = {
  things: 'likes',
  gone: 'This post no longer exists.',
  failed: 'Your like could not be saved. Please try again.',
};

const CONTROL =
  'inline-flex items-center gap-1.5 rounded-md border border-line px-2.5 py-1 text-sm font-medium hover:bg-surface focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60';

/**
 * The Like control of a post card (docs/adr/0021). Decided in the browser from the session, so
 * the cached HTML is the same for everyone: on the server and while the session or the viewer's
 * state loads, it's a disabled button with the cached count; signed out, a link to sign in.
 */
export function LikeButton({ post, viewer }: { post: Post; viewer: Viewer }) {
  const shown = overlayPostState(post, viewer);

  if (viewer.status === 'anonymous') {
    return <SignInToLike likeCount={shown.likeCount} />;
  }
  if (viewer.status === 'loading') {
    return (
      <button type="button" disabled aria-pressed={false} className={CONTROL}>
        <span aria-hidden="true">♡</span> {shown.likeCount}
        <span className="sr-only"> {shown.likeCount === 1 ? 'like' : 'likes'}</span>
      </button>
    );
  }
  return <ActiveLikeButton postId={post.id} cached={{ on: shown.liked, count: shown.likeCount }} />;
}

/**
 * Signed out: a link to sign in and come back, to the same search too. A component of its own because
 * useSearchParams() would make a prerendered page wait for the request; the server never renders this
 * one (there, the session is always loading).
 */
function SignInToLike({ likeCount }: { likeCount: number }) {
  const pathname = usePathname();
  const query = useSearchParams().toString();
  return (
    <Link href={signInHref(pathname, query)} className={CONTROL}>
      <span aria-hidden="true">♡</span> {likeCount}
      {/* Text, not an aria-label: a label would replace the number people see, and someone who says
          what they see ("click 4") would reach nothing (WCAG 2.5.3). */}
      <span className="sr-only">
        {likeCount === 1 ? ' like' : ' likes'}. Sign in to like this post
      </span>
    </Link>
  );
}

/** The working button: hooks/use-toggle.ts, with one queue per post. */
function ActiveLikeButton({ postId, cached }: { postId: string; cached: ToggleValue }) {
  const queryClient = useQueryClient();
  const session = useSession();
  const userId = session.status === 'authenticated' ? session.user.id : '';
  const statesKey = postStateKeys.all(userId);
  /** The post-state queries that hold this post (one per page it appears on). */
  const holds = (key: readonly unknown[]) => idsOfKey(key).includes(postId);

  const { shown, error, toggle } = useToggle({
    scope: `like:${postId}`,
    cached,
    statesKey,
    holds,
    send: (liked) => setLike(postId, liked),
    onAnswer: (result) => {
      queryClient.setQueriesData<PostState[]>(
        { queryKey: statesKey, predicate: (query) => holds(query.queryKey) },
        (states) => states && applyLikeResult(states, postId, result),
      );
    },
    errorMessage: (caught) => toggleErrorMessage(caught, MESSAGES),
  });

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button
        type="button"
        aria-pressed={shown.on}
        onClick={toggle}
        className={`${CONTROL} ${shown.on ? 'border-accent text-accent' : ''}`}
      >
        <span aria-hidden="true">{shown.on ? '♥' : '♡'}</span> Like
        <span className="text-muted">
          {shown.count}
          <span className="sr-only"> {shown.count === 1 ? 'like' : 'likes'}</span>
        </span>
      </button>
      {error && (
        <span role="alert" className="text-sm text-danger">
          {error}
        </span>
      )}
    </span>
  );
}
