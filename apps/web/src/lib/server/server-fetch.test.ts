import { VIA_HEADER } from '@devconnect/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import vercelConfig from '../../../vercel.json';
import { serverFetch } from './server-fetch';

vi.mock('server-only', () => ({}));

const FAKE_SECRET = 'not-a-real-secret-only-for-this-test-1234567';

function fakeFetch() {
  const fetchMock = vi.fn((url: string, init: RequestInit) => {
    void url;
    void init;
    return Promise.resolve(new Response('{}'));
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const headersOf = (init: RequestInit | undefined) => new Headers(init?.headers);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('serverFetch', () => {
  it('calls the API directly, with the secret and the caller’s own options', async () => {
    vi.stubEnv('PROXY_SECRET', FAKE_SECRET);
    const fetchMock = fakeFetch();

    await serverFetch('/auth/me', { cache: 'no-store', headers: { Authorization: 'Bearer x' } });

    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe('http://localhost:4000/api/v1/auth/me');
    expect(init?.cache).toBe('no-store');
    expect(headersOf(init).get('authorization')).toBe('Bearer x');
    expect(headersOf(init).get(VIA_HEADER)).toBe(`web:${FAKE_SECRET}`);
  });

  it('sends no such header without a secret (local work)', async () => {
    vi.stubEnv('PROXY_SECRET', '');
    const fetchMock = fakeFetch();

    await serverFetch('/posts');

    expect(headersOf(fetchMock.mock.calls[0]?.[1]).has(VIA_HEADER)).toBe(false);
  });
});

describe('vercel.json', () => {
  it('sets the same header on every browser request to /api, and replaces a visitor’s own', () => {
    expect(vercelConfig.routes).toEqual([
      {
        src: '/api/(.*)',
        continue: true, // … to Next.js' own /api rewrite
        transforms: [
          {
            type: 'request.headers',
            op: 'set',
            target: { key: VIA_HEADER },
            args: 'edge:${PROXY_SECRET}',
            env: ['PROXY_SECRET'],
          },
        ],
      },
    ]);
  });
});
