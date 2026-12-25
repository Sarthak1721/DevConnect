import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { logger } from '../../lib/logger';
import { isLeakedPassword } from './leaked-passwords';

const PASSWORD = 'correct horse battery staple';
const HASH = createHash('sha1').update(PASSWORD).digest('hex').toUpperCase();
const OURS = HASH.slice(5);
const OTHER = '0'.repeat(35);

const warn = vi.spyOn(logger, 'warn');

function answer(respond: (url: string, init: RequestInit) => Promise<Response>) {
  const fetchMock = vi.fn(respond);
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const lines =
  (...entries: string[]) =>
  () =>
    Promise.resolve(new Response(entries.join('\r\n')));

beforeEach(() => {
  warn.mockReset().mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('isLeakedPassword', () => {
  it('sends only the first five characters of the hash, and asks for padding', async () => {
    const fetchMock = answer(lines(`${OTHER}:3`));
    await isLeakedPassword(PASSWORD);

    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe(`https://api.pwnedpasswords.com/range/${HASH.slice(0, 5)}`);
    const headers = new Headers(init?.headers);
    expect(headers.get('add-padding')).toBe('true');
    expect(headers.get('user-agent')).toBe('DevConnect');
    expect(init?.redirect).toBe('error');
    expect(init?.body).toBeUndefined();
  });

  it.each([
    ['found', [`${OTHER}:3`, `${OURS}:42`], true],
    ['found on the last line', [`${OTHER}:3`, `${OURS}:1`, ''], true],
    ['not found', [`${OTHER}:3`], false],
    ['only a padding line', [`${OTHER}:3`, `${OURS}:0`], false],
    ['an empty answer', [], false],
  ])('%s', async (_name, entries, expected) => {
    answer(lines(...entries));
    await expect(isLeakedPassword(PASSWORD)).resolves.toBe(expected);
    expect(warn).not.toHaveBeenCalled();
  });

  it('counts both Unicode spellings of a password as the same one', async () => {
    const hash = createHash('sha1').update('caf\u00e9 au lait at dawn').digest('hex').toUpperCase();
    answer(lines(`${hash.slice(5)}:7`));
    await expect(isLeakedPassword('cafe\u0301 au lait at dawn')).resolves.toBe(true);
  });

  it.each([
    ['network', () => Promise.reject(new TypeError(`fetch failed: ${HASH.slice(0, 5)}`)), {}],
    ['timeout', () => Promise.reject(new DOMException('late', 'TimeoutError')), {}],
    ['status', () => Promise.resolve(new Response('no', { status: 503 })), { status: 503 }],
  ])('lets the password through with one warning (%s)', async (reason, respond, extra) => {
    answer(respond);
    await expect(isLeakedPassword(PASSWORD)).resolves.toBe(false);

    expect(warn).toHaveBeenCalledExactlyOnceWith(
      { event: 'auth.leak_check_unavailable', reason, ...extra },
      expect.any(String),
    );
    const logged = JSON.stringify(warn.mock.calls);
    for (const secret of [PASSWORD, HASH.slice(0, 5), OURS]) expect(logged).not.toContain(secret);
  });
});
