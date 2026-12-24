import { decodeCursor } from '@devconnect/shared';
import { describe, expect, it } from 'vitest';
import type { PostRow } from './posts.repository';
import { toPage, toPost } from './posts.service';

function row(n: number): PostRow {
  return {
    id: `01953f2a-7c1e-7b40-9a11-${String(n).padStart(12, '0')}`,
    username: 'ada',
    name: 'Ada Lovelace',
    avatar_url: 'https://example.com/ada.jpg',
    content: `post ${n}`,
    created_at: `2026-12-19T09:30:0${n}.123Z`,
    edited_at: null,
    like_count: 2,
    comment_count: 1,
  };
}

describe('toPost', () => {
  it('maps the row field by field', () => {
    expect(toPost(row(1))).toEqual({
      id: '01953f2a-7c1e-7b40-9a11-000000000001',
      author: {
        username: 'ada',
        name: 'Ada Lovelace',
        avatarUrl: 'https://example.com/ada.jpg',
      },
      content: 'post 1',
      createdAt: '2026-12-19T09:30:01.123Z',
      editedAt: null,
      likeCount: 2,
      commentCount: 1,
    });
  });
});

describe('toPage', () => {
  it('drops the extra row and points the cursor at the last row shown', () => {
    const page = toPage([row(3), row(2), row(1)], 2);

    expect(page.posts.map((post) => post.content)).toEqual(['post 3', 'post 2']);
    expect(decodeCursor(page.nextCursor ?? '')).toEqual({
      createdAt: row(2).created_at,
      id: row(2).id,
    });
  });

  it('has no next page when no extra row came back', () => {
    expect(toPage([row(2), row(1)], 2).nextCursor).toBeNull();
    expect(toPage([], 20)).toEqual({ posts: [], nextCursor: null });
  });
});
