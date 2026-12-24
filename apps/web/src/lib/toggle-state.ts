import { ApiRequestError } from './api-client';

/**
 * The local state of an on/off button with a count, Like (docs/adr/0021) and Follow (0023), while
 * requests are in flight. Pure functions, so fast clicks and failures are easy to test
 * (toggle-state.test.ts); hooks/use-toggle.ts connects them to TanStack Query.
 *
 * One source of truth: when nothing is pending, the button shows the viewer-state cache (the API's
 * last answer, laid over the cached page). Only while requests are in flight does it show an
 * optimistic value of its own. Every click flips what is shown and sends the request for that
 * target (PUT for on, DELETE for off). One item's requests run one after another (a mutation
 * scope such as like:<postId>), and each is idempotent, so the last click decides the end state.
 */
export type ToggleValue = { on: boolean; count: number };

export type ToggleLocal = {
  /** Requests sent and not yet answered. */
  pending: number;
  /** What to show while pending > 0: the target of the latest click. */
  optimistic: ToggleValue | null;
  /**
   * Why the request that settled last failed: set by a failure, cleared by a success (a later
   * request reached the API, so the earlier failure no longer describes what is shown) or by the
   * next click.
   */
  error: string | undefined;
};

export const IDLE: ToggleLocal = { pending: 0, optimistic: null, error: undefined };

/** What the button shows: the optimistic value while requests are in flight, else the cache's. */
export function shownToggle(local: ToggleLocal, cached: ToggleValue): ToggleValue {
  return local.pending > 0 && local.optimistic ? local.optimistic : cached;
}

/** A click: flip what's shown; the caller sends the request for `target.on`. */
export function clickToggle(
  local: ToggleLocal,
  cached: ToggleValue,
): { local: ToggleLocal; target: ToggleValue } {
  const current = shownToggle(local, cached);
  const target = {
    on: !current.on,
    count: Math.max(0, current.count + (current.on ? -1 : 1)),
  };
  return { local: { pending: local.pending + 1, optimistic: target, error: undefined }, target };
}

/**
 * A request finished. Its answer has already gone into the viewer-state cache (on success), so
 * once none is pending the button falls back to that cache: the API's count after a success, the
 * last confirmed state after a failure (the rollback). While later clicks are still in flight,
 * their optimistic value stays on screen. `error` is that request's failure message; undefined for
 * a success.
 */
export function settleToggle(local: ToggleLocal, error?: string): ToggleLocal {
  const pending = Math.max(0, local.pending - 1);
  return {
    pending,
    optimistic: pending > 0 ? local.optimistic : null,
    // The outcome of the request that just settled, not the worst one so far: a failed PUT followed
    // by a successful DELETE leaves nothing to apologise for.
    error,
  };
}

export type ToggleMessages = {
  /** What there were too many of (429): "likes", "follows". */
  things: string;
  /** 404: what the button was about is gone. */
  gone: string;
  /** Anything that isn't an answer from the API. */
  failed: string;
};

/** What to tell the viewer when a change failed. */
export function toggleErrorMessage(error: unknown, messages: ToggleMessages): string {
  if (error instanceof ApiRequestError) {
    if (error.code === 'RATE_LIMITED') {
      const minutes = Math.max(1, Math.ceil((error.retryAfterSeconds ?? 60) / 60));
      return `Too many ${messages.things}. Please try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`;
    }
    if (error.status === 404) return messages.gone;
    return error.message;
  }
  return messages.failed;
}
