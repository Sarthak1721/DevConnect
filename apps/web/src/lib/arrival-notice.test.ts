import { afterEach, describe, expect, it, vi } from 'vitest';
import { ARRIVAL_ANNOUNCE_DELAY_MS, readArrival, scheduleArrival } from './arrival-notice';
import { POST_DELETED_NOTICES } from './post-deleted';

const profile = 'https://dev-connect.example/u/ada';

describe('readArrival with ?deleted= (Phase 6)', () => {
  it('shows "Post deleted." for deleted=1 and removes the parameter', () => {
    expect(readArrival(`${profile}?deleted=1`, 'deleted', POST_DELETED_NOTICES)).toEqual({
      value: '1',
      notice: { tone: 'status', text: 'Post deleted.' },
      cleanUrl: '/u/ada',
    });
  });

  it('removes but never shows an unknown value, prototype names included', () => {
    for (const word of ['2', 'constructor', '__proto__', '%3Cb%3E']) {
      expect(readArrival(`${profile}?deleted=${word}`, 'deleted', POST_DELETED_NOTICES)).toEqual({
        value: null,
        notice: null,
        cleanUrl: '/u/ada',
      });
    }
  });

  it('keeps other parameters and the hash, and does nothing without the parameter', () => {
    expect(
      readArrival(`${profile}?a=b&deleted=1#posts`, 'deleted', POST_DELETED_NOTICES).cleanUrl,
    ).toBe('/u/ada?a=b#posts');
    expect(readArrival(profile, 'deleted', POST_DELETED_NOTICES).cleanUrl).toBeNull();
  });
});

describe('scheduleArrival', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('calls back with the message and value after the delay, once', () => {
    vi.useFakeTimers();
    const onArrive = vi.fn();
    scheduleArrival(readArrival(`${profile}?deleted=1`, 'deleted', POST_DELETED_NOTICES), onArrive);
    vi.advanceTimersByTime(ARRIVAL_ANNOUNCE_DELAY_MS - 1);
    expect(onArrive).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onArrive).toHaveBeenCalledExactlyOnceWith(POST_DELETED_NOTICES['1'], '1');
  });

  it('schedules nothing for an unknown value or no arrival', () => {
    vi.useFakeTimers();
    scheduleArrival(readArrival(`${profile}?deleted=9`, 'deleted', POST_DELETED_NOTICES), vi.fn());
    scheduleArrival(null, vi.fn());
    expect(vi.getTimerCount()).toBe(0);
  });
});
