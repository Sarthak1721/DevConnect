import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { endSession, getSnapshot, refreshSession, restoreSession } from './session';

const session = {
  user: {
    id: '019a8e2f-5c3b-7d2e-9f10-2b3c4d5e6f70',
    username: 'ada',
    name: 'Ada Lovelace',
    email: 'ada@example.com',
    avatarUrl: null,
  },
  accessToken: 'header.payload.signature',
  expiresIn: 900,
};
const ok = () => new Response(JSON.stringify({ success: true, data: session }));
const busy = (retryAfter?: string) =>
  new Response('{}', {
    status: 429,
    headers: retryAfter === undefined ? {} : { 'retry-after': retryAfter },
  });

/** Answers the refresh calls in turn. */
function answers(...responses: Response[]) {
  const fetchMock = vi.fn(() =>
    Promise.resolve(responses.shift() ?? new Response('', { status: 500 })),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

/** Stands for <html>. */
let html: { dataset: Record<string, string> };

beforeEach(() => {
  vi.useFakeTimers();
  html = { dataset: {} };
  vi.stubGlobal('document', { cookie: 'dc_has_session=1', documentElement: html });
});

afterEach(() => {
  endSession();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('a refresh that is answered with 429', () => {
  it('waits for Retry-After and tries once more', async () => {
    const fetchMock = answers(busy('2'), ok());
    const refreshed = refreshSession();

    await vi.advanceTimersByTimeAsync(1_999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await expect(refreshed).resolves.toMatchObject({ user: { username: 'ada' } });
    expect(getSnapshot().status).toBe('authenticated');
  });

  it.each([
    ['600', 5_000],
    [undefined, 1_000],
    ['soon', 1_000],
  ])('Retry-After %s: waits %i ms', async (retryAfter, ms) => {
    const fetchMock = answers(busy(retryAfter), ok());
    const refreshed = refreshSession();
    await vi.advanceTimersByTimeAsync(ms - 1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await refreshed;
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('gives up after the second one', async () => {
    const fetchMock = answers(busy('1'), busy('1'), ok());
    const restored = restoreSession();
    await vi.advanceTimersByTimeAsync(10_000);
    await restored;
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(getSnapshot().status).toBe('anonymous');
  });
});

describe('<html data-session>', () => {
  it('says whether somebody is signed in', async () => {
    answers(ok());
    await refreshSession();
    expect(html.dataset).toEqual({ session: 'in' });
    endSession();
    expect(html.dataset).toEqual({});
  });

  it('takes the guess back when the hint cookie was wrong', async () => {
    html.dataset.session = 'in'; // the script in <head>
    answers(new Response('', { status: 401 }));
    await restoreSession();
    expect(html.dataset).toEqual({});
  });
});
