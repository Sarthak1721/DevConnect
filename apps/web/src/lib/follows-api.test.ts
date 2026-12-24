import type { FollowState } from '@devconnect/shared';
import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import {
  afterFollowChange,
  applyFollowResult,
  followListKeys,
  followStateKeys,
  invalidateOwnFollowState,
  keyHoldsUser,
  overlayFollowState,
} from './follows-api';

function state(username: string, change: Partial<FollowState> = {}): FollowState {
  return {
    username,
    following: false,
    followsMe: false,
    followerCount: 3,
    followingCount: 2,
    postCount: 1,
    ...change,
  };
}

describe('overlayFollowState', () => {
  const cached = { followerCount: 3, followingCount: 2, postCount: 1 };
  const plain = { ...cached, following: false, followsMe: false };

  it('shows the cached counts while loading, signed out, or without an answer', () => {
    expect(overlayFollowState(cached, { status: 'loading' })).toEqual(plain);
    expect(overlayFollowState(cached, { status: 'anonymous' })).toEqual(plain);
    expect(overlayFollowState(cached, { status: 'ready', state: undefined })).toEqual(plain);
  });

  it('lets the live answer win, zeros included', () => {
    const live = state('ada', { following: true, followsMe: true, followerCount: 0, postCount: 9 });
    expect(overlayFollowState(cached, { status: 'ready', state: live })).toEqual({
      following: true,
      followsMe: true,
      followerCount: 0,
      followingCount: 2,
      postCount: 9,
    });
  });

  it('keeps counts the previous API did not send unknown, never 0', () => {
    expect(overlayFollowState({}, { status: 'anonymous' }).followerCount).toBeUndefined();
  });
});

describe('keyHoldsUser', () => {
  it('matches whole names only', () => {
    const key = followStateKeys.page('u1', ['ada-l', 'linus']);
    expect(keyHoldsUser(key, 'linus')).toBe(true);
    expect(keyHoldsUser(key, 'ada')).toBe(false);
    expect(keyHoldsUser(followStateKeys.all('u1'), 'ada')).toBe(false);
  });
});

describe('after a follow', () => {
  const me = { id: 'u1', username: 'me-myself' };
  const result = { following: true, followerCount: 8 };

  it("changes the user's flag and count only", () => {
    const states = [state('ada', { followsMe: true }), state('linus')];
    expect(applyFollowResult(states, 'ada', result)).toEqual([
      state('ada', { followsMe: true, following: true, followerCount: 8 }),
      states[1],
    ]);
  });

  it('updates every entry with that user and marks what else changed as stale', () => {
    const client = new QueryClient();
    const profile = followStateKeys.page(me.id, ['ada']);
    const list = followStateKeys.page(me.id, ['linus', 'ada']);
    const own = followStateKeys.page(me.id, [me.username]);
    const other = followStateKeys.page(me.id, ['linus']);
    client.setQueryData(profile, [state('ada')]);
    client.setQueryData(list, [state('linus'), state('ada')]);
    client.setQueryData(own, [state(me.username)]);
    client.setQueryData(other, [state('linus')]);
    const lists = [
      followListKeys.list('followers', 'ada'),
      followListKeys.list('following', me.username),
      followListKeys.list('following', 'ada'),
      followListKeys.list('followers', me.username),
    ];
    for (const key of lists) client.setQueryData(key, { pages: [], pageParams: [] });

    afterFollowChange(client, me, 'ada', result);

    const followed = state('ada', { following: true, followerCount: 8 });
    expect(client.getQueryData(profile)).toEqual([followed]);
    expect(client.getQueryData(list)).toEqual([state('linus'), followed]);
    const stale = (key: readonly unknown[]) => client.getQueryState(key)?.isInvalidated;
    expect(lists.map(stale)).toEqual([true, true, false, false]);
    expect([own, profile, list, other].map(stale)).toEqual([true, false, false, false]);
  });

  it("marks the viewer's own entry after a post, and nobody else's", async () => {
    const client = new QueryClient();
    const own = followStateKeys.page(me.id, [me.username]);
    const other = followStateKeys.page(me.id, ['ada']);
    client.setQueryData(own, [state(me.username)]);
    client.setQueryData(other, [state('ada')]);
    await invalidateOwnFollowState(client, me);
    expect(client.getQueryState(own)?.isInvalidated).toBe(true);
    expect(client.getQueryState(other)?.isInvalidated).toBe(false);
  });
});
