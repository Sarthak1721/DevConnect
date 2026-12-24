import { decodeFollowCursor } from '@devconnect/shared';
import { describe, expect, it } from 'vitest';
import type { FollowUserRow } from './follows.repository';
import { toPage } from './follows.service';

function row(n: number): FollowUserRow {
  return {
    username: `user-${n}`,
    name: `User ${n}`,
    headline: null,
    avatar_url: null,
    followed_at: `2026-12-23T10:00:00.00${n}Z`,
  };
}

describe('toPage', () => {
  it('drops the extra row and points the cursor at the last row shown', () => {
    const page = toPage([row(3), row(2), row(1)], 2);
    expect(page.users.map((user) => user.username)).toEqual(['user-3', 'user-2']);
    expect(decodeFollowCursor(page.nextCursor ?? '')).toEqual({
      createdAt: '2026-12-23T10:00:00.002Z',
      username: 'user-2',
    });
  });

  it('has no cursor on the last page, and never puts the follow time in a row', () => {
    const page = toPage([row(1)], 2);
    expect(page).toEqual({
      users: [{ username: 'user-1', name: 'User 1', headline: null, avatarUrl: null }],
      nextCursor: null,
    });
    expect(toPage([], 2)).toEqual({ users: [], nextCursor: null });
  });
});
