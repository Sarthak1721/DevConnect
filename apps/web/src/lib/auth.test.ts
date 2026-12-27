import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiFetch } from './api-client';
import { changePassword, deleteAccount, safeNextPath, signInHref } from './auth';
import { endSession, getAccessToken, getSnapshot } from './session';

const origin = 'http://localhost:3000';

describe('safeNextPath', () => {
  it.each([
    ['?next=/feed', '/feed'],
    ['?next=/u/ada?tab=posts#top', '/u/ada?tab=posts#top'],
    ['?next=%2Fsettings', '/settings'],
  ])('keeps a page of this site: %s → %s', (search, expected) => {
    expect(safeNextPath(search, origin)).toBe(expected);
  });

  it.each([
    ['no next at all', ''],
    ['another site', '?next=https://evil.example/login'],
    ['a protocol-relative URL', '?next=//evil.example'],
    ['a backslash browsers read as a slash', '?next=/%5Cevil.example'],
    ['a tab that URL parsing removes', '?next=/%09/evil.example'],
    ['a javascript: URL', '?next=javascript:alert(document.cookie)'],
    ['something that is not a URL', '?next=http://[not-a-host'],
  ])('falls back to /feed for %s', (_case, search) => {
    expect(safeNextPath(search, origin)).toBe('/feed');
  });
});

describe('signInHref', () => {
  it.each(['', 'q=c%2B%2B&type=people', 'q=%22a+b%22+-c&sort=newest'])(
    'leads back to the same address: ?%s',
    (query) => {
      const login = new URL(signInHref('/search', query), 'https://devconnect.example');
      expect(safeNextPath(login.search, login.origin)).toBe(query ? `/search?${query}` : '/search');
    },
  );
});

describe('requests that replace the session', () => {
  const user = {
    id: '019a8e2f-5c3b-7d2e-9f10-2b3c4d5e6f70',
    username: 'ada',
    name: 'Ada Lovelace',
    email: 'ada@example.com',
    avatarUrl: null,
  };
  const session = (accessToken: string) =>
    new Response(JSON.stringify({ success: true, data: { user, accessToken, expiresIn: 900 } }));
  const expired = () =>
    new Response(
      JSON.stringify({ success: false, message: 'Expired.', error: { code: 'TOKEN_EXPIRED' } }),
      { status: 401 },
    );

  /** What happened, in order: the lock taken and freed, and the requests. */
  let log: string[] = [];
  let held = false;

  /** Like the browser's locks, but asking for the lock while holding it fails instead of hanging. */
  const locks = {
    request: async (_name: string, task: () => Promise<unknown>) => {
      if (held) throw new Error('The lock was requested while it was held');
      held = true;
      log.push('lock');
      try {
        return await task();
      } finally {
        held = false;
        log.push('unlock');
      }
    },
  };

  function answer(respond: (path: string) => Response) {
    vi.stubGlobal('fetch', (path: string, init: RequestInit) => {
      const authorization = new Headers(init.headers).get('authorization');
      log.push(`${init.method} ${path}${authorization ? ` (${authorization})` : ''}`);
      return Promise.resolve(respond(path));
    });
  }

  beforeEach(() => {
    vi.useFakeTimers();
    log = [];
    held = false;
    vi.stubGlobal('navigator', { locks });
  });
  afterEach(() => {
    endSession();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('a new password: refresh, then the request with the fresh token under the lock', async () => {
    answer((path) => session(path.endsWith('/refresh') ? 'fresh' : 'after-change'));
    await changePassword({ currentPassword: 'old', newPassword: 'new' });

    expect(log).toEqual([
      'lock',
      'POST /api/v1/auth/refresh',
      'unlock',
      'lock',
      'PUT /api/v1/auth/password (Bearer fresh)',
      'unlock',
    ]);
    expect(getAccessToken()).toBe('after-change');
  });

  it('never refreshes while it holds the lock, not even for an expired token', async () => {
    answer((path) => (path.endsWith('/refresh') ? session('fresh') : expired()));
    await expect(deleteAccount('secret')).rejects.toMatchObject({ code: 'TOKEN_EXPIRED' });
    expect(log.filter((entry) => entry.includes('/refresh'))).toHaveLength(1);
    expect(held).toBe(false);
  });

  it.each(['TOKEN_EXPIRED', 'UNAUTHENTICATED'])(
    'a token refused with %s: one refresh, one repeat, and no more',
    async (code) => {
      const refused = () =>
        new Response(JSON.stringify({ success: false, message: 'No.', error: { code } }), {
          status: 401,
        });
      let refreshes = 0;
      answer((path) => (path.endsWith('/refresh') ? session(`token-${++refreshes}`) : refused()));
      await expect(apiFetch('/feed', { auth: true })).rejects.toMatchObject({ code });
      expect(log.filter((entry) => entry.includes('/api/'))).toEqual([
        'POST /api/v1/auth/refresh', // no token yet
        'GET /api/v1/feed (Bearer token-1)',
        'POST /api/v1/auth/refresh',
        'GET /api/v1/feed (Bearer token-2)',
      ]);
    },
  );

  it('a deleted account leaves the session store alone: the page is about to leave', async () => {
    answer((path) =>
      path.endsWith('/refresh') ? session('fresh') : new Response(null, { status: 204 }),
    );
    await deleteAccount('secret');
    expect(getSnapshot().status).toBe('authenticated');
  });

  it('works without Web Locks', async () => {
    vi.stubGlobal('navigator', {});
    answer((path) => session(path.endsWith('/refresh') ? 'fresh' : 'after-change'));
    await changePassword({ currentPassword: 'old', newPassword: 'new' });
    expect(getAccessToken()).toBe('after-change');
  });
});
