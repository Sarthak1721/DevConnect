import { decodeCursor } from '@devconnect/shared';
import { describe, expect, it } from 'vitest';
import type { PostRow } from './posts.repository';
import { toImageEdit, toPage, toPost } from './posts.service';

function row(n: number): PostRow {
  return {
    id: `01953f2a-7c1e-7b40-9a11-${String(n).padStart(12, '0')}`,
    username: 'ada',
    name: 'Ada Lovelace',
    avatar_url: 'https://example.com/ada.jpg',
    content: `post ${n}`,
    image_url: null,
    image_width: null,
    image_height: null,
    image_alt: null,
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
      image: null,
      createdAt: '2026-12-19T09:30:01.123Z',
      editedAt: null,
      likeCount: 2,
      commentCount: 1,
    });
  });
});

describe("toPost's image", () => {
  it('has the address, the size and the description', () => {
    const image = {
      image_url: 'https://example.com/a.jpg',
      image_width: 1600,
      image_height: 900,
      image_alt: 'A terminal',
    };
    expect(toPost({ ...row(1), ...image }).image).toEqual({
      url: 'https://example.com/a.jpg',
      width: 1600,
      height: 900,
      alt: 'A terminal',
    });
  });
});

describe('toImageEdit', () => {
  it.each([
    [undefined, undefined],
    [null, { kind: 'remove' }],
    [{ uploadId: 'u1' }, { kind: 'replace', uploadId: 'u1', alt: null }],
    [
      { uploadId: 'u1', alt: 'A terminal' },
      { kind: 'replace', uploadId: 'u1', alt: 'A terminal' },
    ],
    [{ alt: 'A terminal' }, { kind: 'describe', alt: 'A terminal' }],
    [{ alt: null }, { kind: 'describe', alt: null }],
  ])('%j → %j', (input, edit) => {
    expect(toImageEdit(input)).toEqual(edit);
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
