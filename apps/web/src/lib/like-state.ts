import { ApiRequestError } from './api-client';

/**
 * The Like button's local state while requests are in flight (docs/adr/0021). Pure functions, so
 * fast clicks and failures are easy to test (like-state.test.ts).
 *
 * One source of truth: when nothing is pending, the button shows the post-state cache (the API's
 * last answer, laid over the cached page). Only while requests are in flight does it show an
 * optimistic value of its own. Every click flips what is shown and sends the request for that
 * target (PUT for liked, DELETE for not liked). One post's requests run one after another (the
 * mutation scope like:<postId>), and each is idempotent, so the last click decides the end state.
 */
export type LikeCounts = { liked: boolean; likeCount: number };

export type LikeLocal = {
  /** Requests sent and not yet answered. */
  pending: number;
  /** What to show while pending > 0: the target of the latest click. */
  optimistic: LikeCounts | null;
  /**
   * Why the request that settled last failed: set by a failure, cleared by a success (a later
   * request reached the API, so the earlier failure no longer describes what is shown) or by the
   * next click.
   */
  error: string | undefined;
};

export const IDLE: LikeLocal = { pending: 0, optimistic: null, error: undefined };

/** What the button shows: the optimistic value while requests are in flight, else the cache's. */
export function shownLike(local: LikeLocal, cached: LikeCounts): LikeCounts {
  return local.pending > 0 && local.optimistic ? local.optimistic : cached;
}

/** A click: flip what's shown; the caller sends the request for `target.liked`. */
export function clickLike(
  local: LikeLocal,
  cached: LikeCounts,
): { local: LikeLocal; target: LikeCounts } {
  const current = shownLike(local, cached);
  const target = {
    liked: !current.liked,
    likeCount: Math.max(0, current.likeCount + (current.liked ? -1 : 1)),
  };
  return { local: { pending: local.pending + 1, optimistic: target, error: undefined }, target };
}

/**
 * A request finished. Its answer has already gone into the post-state cache (on success), so once
 * none is pending the button falls back to that cache: the API's count after a success, the last
 * confirmed state after a failure (the rollback). While later clicks are still in flight, their
 * optimistic value stays on screen. `error` is that request's failure message; undefined for a
 * success.
 */
export function settleLike(local: LikeLocal, error?: string): LikeLocal {
  const pending = Math.max(0, local.pending - 1);
  return {
    pending,
    optimistic: pending > 0 ? local.optimistic : null,
    // The outcome of the request that just settled, not the worst one so far: a failed PUT followed
    // by a successful DELETE leaves nothing to apologise for.
    error,
  };
}

/** What to tell the viewer when a like or unlike failed. */
export function likeErrorMessage(error: unknown): string {
  if (error instanceof ApiRequestError) {
    if (error.code === 'RATE_LIMITED') {
      const minutes = Math.max(1, Math.ceil((error.retryAfterSeconds ?? 60) / 60));
      return `Too many likes. Please try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`;
    }
    if (error.status === 404) return 'This post no longer exists.';
    return error.message;
  }
  return 'Your like could not be saved. Please try again.';
}
