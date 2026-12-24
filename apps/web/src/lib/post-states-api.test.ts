import type { Post, PostState } from '@devconnect/shared';
import { describe, expect, it } from 'vitest';
import { applyLikeResult, idsOfKey, overlayPostState, postStateKeys } from './post-states-api';

const post: Post = {
  id: 'p1',
  author: { username: 'ada', name: 'Ada', avatarUrl: null },
  content: 'hi',
  image: null,
  createdAt: '2026-12-19T09:30:00.123Z',
  editedAt: null,
  likeCount: 3,
  commentCount: 2,
};

describe('overlayPostState', () => {
  it('shows the cached counts while loading and when signed out', () => {
    const cached = { liked: false, likeCount: 3, commentCount: 2 };
    expect(overlayPostState(post, { status: 'loading' })).toEqual(cached);
    expect(overlayPostState(post, { status: 'anonymous' })).toEqual(cached);
    expect(overlayPostState(post, { status: 'ready', state: undefined })).toEqual(cached);
  });

  it("lays the viewer's live state over the cached page", () => {
    const state: PostState = { postId: 'p1', liked: true, likeCount: 9, commentCount: 5 };
    expect(overlayPostState(post, { status: 'ready', state })).toEqual({
      liked: true,
      likeCount: 9,
      commentCount: 5,
    });
  });
});

describe('post-state keys and updates', () => {
  it('reads the ids back from a key', () => {
    expect(idsOfKey(postStateKeys.page('u1', ['a', 'b']))).toEqual(['a', 'b']);
    expect(idsOfKey(postStateKeys.all('u1'))).toEqual([]);
  });

  it("writes a like's answer into the post's entry only", () => {
    const states: PostState[] = [
      { postId: 'p1', liked: false, likeCount: 3, commentCount: 2 },
      { postId: 'p2', liked: false, likeCount: 1, commentCount: 0 },
    ];
    expect(applyLikeResult(states, 'p1', { liked: true, likeCount: 4 })).toEqual([
      { postId: 'p1', liked: true, likeCount: 4, commentCount: 2 },
      { postId: 'p2', liked: false, likeCount: 1, commentCount: 0 },
    ]);
  });
});
