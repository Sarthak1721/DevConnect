import { describe, expect, it } from 'vitest';
import { ApiRequestError } from './api-client';
import {
  clickLike,
  IDLE,
  type LikeCounts,
  type LikeLocal,
  likeErrorMessage,
  settleLike,
  shownLike,
} from './like-state';

const NOT_LIKED: LikeCounts = { liked: false, likeCount: 4 };

/** Simulates clicks against a cache that holds `cached` (what the API last said). */
function clicks(times: number, cached: LikeCounts) {
  let local: LikeLocal = IDLE;
  const targets: boolean[] = [];
  for (let i = 0; i < times; i += 1) {
    const next = clickLike(local, cached);
    local = next.local;
    targets.push(next.target.liked);
  }
  return { local, targets };
}

describe('like state', () => {
  it('shows the cache when nothing is pending', () => {
    expect(shownLike(IDLE, NOT_LIKED)).toEqual(NOT_LIKED);
  });

  it('a click shows the target at once and sends it', () => {
    const { local, targets } = clicks(1, NOT_LIKED);
    expect(shownLike(local, NOT_LIKED)).toEqual({ liked: true, likeCount: 5 });
    expect(targets).toEqual([true]);
  });

  it('a fast double click ends where it started: PUT, then DELETE', () => {
    const double = clicks(2, NOT_LIKED);
    let local = double.local;
    expect(double.targets).toEqual([true, false]);
    expect(shownLike(local, NOT_LIKED)).toEqual(NOT_LIKED);

    // The PUT answers (the cache now says liked, 5): the second click's target stays on screen.
    local = settleLike(local);
    expect(shownLike(local, { liked: true, likeCount: 5 })).toEqual(NOT_LIKED);
    // The DELETE answers (the cache says not liked, 4): back to the cache.
    local = settleLike(local);
    expect(local).toEqual(IDLE);
    expect(shownLike(local, NOT_LIKED)).toEqual(NOT_LIKED);
  });

  it('a triple click ends liked: the last click decides', () => {
    const triple = clicks(3, NOT_LIKED);
    let local = triple.local;
    expect(triple.targets).toEqual([true, false, true]);
    local = settleLike(settleLike(local));
    expect(shownLike(local, { liked: false, likeCount: 4 })).toEqual({ liked: true, likeCount: 5 });
    local = settleLike(local);
    // The API's own count wins once nothing is pending (someone else liked meanwhile).
    expect(shownLike(local, { liked: true, likeCount: 6 })).toEqual({ liked: true, likeCount: 6 });
  });

  it('a failure in between keeps the later click on screen, then shows the cache', () => {
    let { local } = clicks(2, NOT_LIKED);
    local = settleLike(local, 'Too many likes.'); // the PUT failed: the cache still says 4
    expect(shownLike(local, NOT_LIKED)).toEqual(NOT_LIKED); // the DELETE's target, still pending
    expect(local.error).toBe('Too many likes.');
    local = settleLike(local);
    expect(shownLike(local, NOT_LIKED)).toEqual(NOT_LIKED);
    expect(local.pending).toBe(0);
  });

  it('failure, then success: no message (the later request reached the API)', () => {
    let { local } = clicks(2, NOT_LIKED);
    local = settleLike(local, 'Your like could not be saved. Please try again.'); // the PUT failed
    expect(local.error).toBe('Your like could not be saved. Please try again.');
    local = settleLike(local); // the DELETE succeeded
    expect(local.error).toBeUndefined();
    expect(local.pending).toBe(0);
    expect(shownLike(local, NOT_LIKED)).toEqual(NOT_LIKED);
  });

  it('a single failure rolls back to the cache (the last confirmed state)', () => {
    let { local } = clicks(1, NOT_LIKED);
    local = settleLike(local, 'This post no longer exists.');
    expect(shownLike(local, NOT_LIKED)).toEqual(NOT_LIKED);
    expect(local.error).toBe('This post no longer exists.');
  });

  it('the next click clears the error', () => {
    const failed = settleLike(clicks(1, NOT_LIKED).local, 'oops');
    expect(clickLike(failed, NOT_LIKED).local.error).toBeUndefined();
  });

  it('never shows a negative count', () => {
    const { local } = clicks(1, { liked: true, likeCount: 0 });
    expect(shownLike(local, NOT_LIKED).likeCount).toBe(0);
  });

  it('explains a 429 in minutes, and a 404', () => {
    const limited = new ApiRequestError(429, 'RATE_LIMITED', 'Too many attempts.', {
      retryAfterSeconds: 90,
    });
    expect(likeErrorMessage(limited)).toBe('Too many likes. Please try again in 2 minutes.');
    expect(likeErrorMessage(new ApiRequestError(404, 'NOT_FOUND', 'No post'))).toBe(
      'This post no longer exists.',
    );
    expect(likeErrorMessage(new Error('x'))).toBe(
      'Your like could not be saved. Please try again.',
    );
  });
});
