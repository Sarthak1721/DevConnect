import { describe, expect, it } from 'vitest';
import { ApiRequestError } from './api-client';
import {
  clickToggle,
  IDLE,
  type ToggleValue,
  type ToggleLocal,
  toggleErrorMessage,
  type ToggleMessages,
  settleToggle,
  shownToggle,
} from './toggle-state';

const LIKES: ToggleMessages = {
  things: 'likes',
  gone: 'This post no longer exists.',
  failed: 'Your like could not be saved. Please try again.',
};
const NOT_LIKED: ToggleValue = { on: false, count: 4 };

/** Simulates clicks against a cache that holds `cached` (what the API last said). */
function clicks(times: number, cached: ToggleValue) {
  let local: ToggleLocal = IDLE;
  const targets: boolean[] = [];
  for (let i = 0; i < times; i += 1) {
    const next = clickToggle(local, cached);
    local = next.local;
    targets.push(next.target.on);
  }
  return { local, targets };
}

describe('toggle state', () => {
  it('shows the cache when nothing is pending', () => {
    expect(shownToggle(IDLE, NOT_LIKED)).toEqual(NOT_LIKED);
  });

  it('a click shows the target at once and sends it', () => {
    const { local, targets } = clicks(1, NOT_LIKED);
    expect(shownToggle(local, NOT_LIKED)).toEqual({ on: true, count: 5 });
    expect(targets).toEqual([true]);
  });

  it('a fast double click ends where it started: PUT, then DELETE', () => {
    const double = clicks(2, NOT_LIKED);
    let local = double.local;
    expect(double.targets).toEqual([true, false]);
    expect(shownToggle(local, NOT_LIKED)).toEqual(NOT_LIKED);

    // The PUT answers (the cache now says liked, 5): the second click's target stays on screen.
    local = settleToggle(local);
    expect(shownToggle(local, { on: true, count: 5 })).toEqual(NOT_LIKED);
    // The DELETE answers (the cache says not liked, 4): back to the cache.
    local = settleToggle(local);
    expect(local).toEqual(IDLE);
    expect(shownToggle(local, NOT_LIKED)).toEqual(NOT_LIKED);
  });

  it('a triple click ends on: the last click decides', () => {
    const triple = clicks(3, NOT_LIKED);
    let local = triple.local;
    expect(triple.targets).toEqual([true, false, true]);
    local = settleToggle(settleToggle(local));
    expect(shownToggle(local, { on: false, count: 4 })).toEqual({ on: true, count: 5 });
    local = settleToggle(local);
    // The API's own count wins once nothing is pending (someone else liked meanwhile).
    expect(shownToggle(local, { on: true, count: 6 })).toEqual({ on: true, count: 6 });
  });

  it('a failure in between keeps the later click on screen, then shows the cache', () => {
    let { local } = clicks(2, NOT_LIKED);
    local = settleToggle(local, 'Too many likes.'); // the PUT failed: the cache still says 4
    expect(shownToggle(local, NOT_LIKED)).toEqual(NOT_LIKED); // the DELETE's target, still pending
    expect(local.error).toBe('Too many likes.');
    local = settleToggle(local);
    expect(shownToggle(local, NOT_LIKED)).toEqual(NOT_LIKED);
    expect(local.pending).toBe(0);
  });

  it('failure, then success: no message (the later request reached the API)', () => {
    let { local } = clicks(2, NOT_LIKED);
    local = settleToggle(local, 'Your like could not be saved. Please try again.'); // the PUT failed
    expect(local.error).toBe('Your like could not be saved. Please try again.');
    local = settleToggle(local); // the DELETE succeeded
    expect(local.error).toBeUndefined();
    expect(local.pending).toBe(0);
    expect(shownToggle(local, NOT_LIKED)).toEqual(NOT_LIKED);
  });

  it('a single failure rolls back to the cache (the last confirmed state)', () => {
    let { local } = clicks(1, NOT_LIKED);
    local = settleToggle(local, 'This post no longer exists.');
    expect(shownToggle(local, NOT_LIKED)).toEqual(NOT_LIKED);
    expect(local.error).toBe('This post no longer exists.');
  });

  it('the next click clears the error', () => {
    const failed = settleToggle(clicks(1, NOT_LIKED).local, 'oops');
    expect(clickToggle(failed, NOT_LIKED).local.error).toBeUndefined();
  });

  it('never shows a negative count', () => {
    const { local } = clicks(1, { on: true, count: 0 });
    expect(shownToggle(local, NOT_LIKED).count).toBe(0);
  });

  it('explains a 429 in minutes, and a 404', () => {
    const limited = new ApiRequestError(429, 'RATE_LIMITED', 'Too many attempts.', {
      retryAfterSeconds: 90,
    });
    expect(toggleErrorMessage(limited, LIKES)).toBe(
      'Too many likes. Please try again in 2 minutes.',
    );
    expect(toggleErrorMessage(new ApiRequestError(404, 'NOT_FOUND', 'No post'), LIKES)).toBe(
      'This post no longer exists.',
    );
    expect(toggleErrorMessage(new Error('x'), LIKES)).toBe(
      'Your like could not be saved. Please try again.',
    );
  });
});
