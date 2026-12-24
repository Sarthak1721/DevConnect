import type { Post } from '@devconnect/shared';
import { describe, expect, it } from 'vitest';
import { postKeys, type PostListData, prependPost, removePost, replacePost } from './posts-api';

function post(n: number, content = `post ${n}`): Post {
  return {
    id: `01953f2a-7c1e-7b40-9a11-${String(n).padStart(12, '0')}`,
    author: { username: 'ada', name: 'Ada', avatarUrl: null },
    content,
    image: null,
    createdAt: '2026-12-19T09:30:00.123Z',
    editedAt: null,
    likeCount: 0,
    commentCount: 0,
  };
}

const twoPages: PostListData = {
  pages: [
    { posts: [post(4), post(3)], nextCursor: 'c1' },
    { posts: [post(2), post(1)], nextCursor: null },
  ],
  pageParams: [null, 'c1'],
};

const contents = (data: PostListData) => data.pages.map((page) => page.posts.map((p) => p.content));

describe('post list cache updates', () => {
  it('prepends a new post to the first page only, and only once', () => {
    const once = prependPost(twoPages, post(5));
    expect(contents(once)).toEqual([
      ['post 5', 'post 4', 'post 3'],
      ['post 2', 'post 1'],
    ]);
    expect(once.pageParams).toEqual([null, 'c1']);
    expect(prependPost(once, post(5))).toBe(once);
  });

  it('replaces an edited post on whichever page holds it', () => {
    expect(contents(replacePost(twoPages, post(2, 'edited')))).toEqual([
      ['post 4', 'post 3'],
      ['edited', 'post 1'],
    ]);
  });

  it('removes a deleted post from every page, keeping the cursors', () => {
    const removed = removePost(twoPages, post(3).id);
    expect(contents(removed)).toEqual([['post 4'], ['post 2', 'post 1']]);
    expect(removed.pages[0]?.nextCursor).toBe('c1');
  });

  it('leaves an empty list alone', () => {
    const empty: PostListData = { pages: [], pageParams: [] };
    expect(prependPost(empty, post(1))).toBe(empty);
  });
});

describe('postKeys', () => {
  it('keys an author by lower-case username, under the shared posts prefix', () => {
    expect(postKeys.byUser('Ada')).toEqual(['posts', 'user', 'ada']);
    expect(postKeys.latest().slice(0, 1)).toEqual(postKeys.all);
  });
});
