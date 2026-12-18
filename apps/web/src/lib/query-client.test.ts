import { describe, expect, it } from 'vitest';
import { sessionUserId, shouldClearCache } from './query-client';

const user = (id: string) => ({
  status: 'authenticated' as const,
  user: { id, username: 'ada', name: 'Ada', email: 'ada@example.com', avatarUrl: null },
});

describe('sessionUserId', () => {
  it('distinguishes loading, signed out and signed in', () => {
    expect(sessionUserId({ status: 'loading' })).toBeUndefined();
    expect(sessionUserId({ status: 'anonymous' })).toBeNull();
    expect(sessionUserId(user('u1'))).toBe('u1');
  });
});

describe('shouldClearCache', () => {
  it.each([
    ['sign-out', 'u1', null, true],
    ['another account signing in', 'u1', 'u2', true],
    ['a token refresh for the same user', 'u1', 'u1', false],
    ['the first restore after a page load', undefined, 'u1', false],
    ['staying signed out', null, null, false],
  ])('%s → %s', (_case, previous, next, expected) => {
    expect(shouldClearCache(previous, next)).toBe(expected);
  });
});
