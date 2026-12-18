import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ARRIVAL_ANNOUNCE_DELAY_MS,
  OUTCOME_NOTICES,
  readGithubOutcome,
  scheduleArrivalNotice,
} from './github-outcome';

const page = 'https://dev-connect.example/settings/profile';

describe('readGithubOutcome', () => {
  it('turns each outcome into our message and drops the parameter', () => {
    expect(readGithubOutcome(`${page}?github=linked`)).toEqual({
      outcome: 'linked',
      notice: OUTCOME_NOTICES.linked,
      cleanUrl: '/settings/profile',
    });
    expect(readGithubOutcome(`${page}?github=taken`).notice?.tone).toBe('alert');
    expect(readGithubOutcome(`${page}?github=cancelled`).notice?.tone).toBe('status');
  });

  it('keeps other parameters and the hash', () => {
    expect(readGithubOutcome(`${page}?tab=a&github=expired#github`).cleanUrl).toBe(
      '/settings/profile?tab=a#github',
    );
  });

  it('never shows an unknown word, but still removes it', () => {
    expect(readGithubOutcome(`${page}?github=%3Cscript%3E`)).toEqual({
      outcome: null,
      notice: null,
      cleanUrl: '/settings/profile',
    });
  });

  it('does nothing without the parameter', () => {
    expect(readGithubOutcome(`${page}?tab=a`)).toEqual({
      outcome: null,
      notice: null,
      cleanUrl: null,
    });
  });
});

describe('scheduleArrivalNotice', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function setup(href: string) {
    vi.useFakeTimers();
    const show = vi.fn();
    const onLinked = vi.fn();
    const cancel = scheduleArrivalNotice(readGithubOutcome(href), { show, onLinked });
    return { show, onLinked, cancel };
  }

  it('leaves the live region empty at first, then sets the message', () => {
    const { show, onLinked } = setup(`${page}?github=linked`);

    expect(show).not.toHaveBeenCalled(); // the first render shows an empty region
    vi.advanceTimersByTime(ARRIVAL_ANNOUNCE_DELAY_MS - 1);
    expect(show).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(show).toHaveBeenCalledExactlyOnceWith(OUTCOME_NOTICES.linked);
    expect(onLinked).toHaveBeenCalledOnce();
  });

  it('refreshes the public page only after a link', () => {
    const { show, onLinked } = setup(`${page}?github=taken`);
    vi.runAllTimers();
    expect(show).toHaveBeenCalledExactlyOnceWith(OUTCOME_NOTICES.taken);
    expect(onLinked).not.toHaveBeenCalled();
  });

  it('does nothing once cancelled (unmount, or React running effects twice in development)', () => {
    const { show, onLinked, cancel } = setup(`${page}?github=linked`);
    cancel();
    vi.runAllTimers();
    expect(show).not.toHaveBeenCalled();
    expect(onLinked).not.toHaveBeenCalled();
  });

  it('schedules nothing without a known outcome', () => {
    vi.useFakeTimers();
    const show = vi.fn();
    scheduleArrivalNotice(readGithubOutcome(`${page}?github=nope`), { show, onLinked: vi.fn() });
    scheduleArrivalNotice(null, { show, onLinked: vi.fn() });
    expect(vi.getTimerCount()).toBe(0);
  });
});
