import type { Comment } from '@devconnect/shared';
import { describe, expect, it } from 'vitest';
import {
  appendReply,
  bumpReplyCount,
  type CommentListData,
  flatten,
  isFullyLoaded,
  mergeOwnReplies,
  prependComment,
  removeComment,
} from './comments-api';

function comment(n: number, extra: Partial<Comment> = {}): Comment {
  return {
    id: `c${n}`,
    postId: 'p1',
    parentId: null,
    author: { username: 'ada', name: 'Ada', avatarUrl: null },
    content: `comment ${n}`,
    createdAt: '2026-12-19T09:30:00.123Z',
    replyCount: 0,
    ...extra,
  };
}

function list(pages: Comment[][], lastCursor: string | null = null): CommentListData {
  return {
    pages: pages.map((comments, i) => ({
      comments,
      nextCursor: i < pages.length - 1 ? `cur${i}` : lastCursor,
    })),
    pageParams: pages.map((_, i) => (i === 0 ? null : `cur${i - 1}`)),
  };
}

const ids = (data: CommentListData) => data.pages.map((page) => page.comments.map((c) => c.id));

describe('comment list cache', () => {
  it('prepends a new comment to the first page, once', () => {
    const data = list([[comment(3), comment(2)], [comment(1)]]);
    const once = prependComment(data, comment(4));
    expect(ids(once)).toEqual([['c4', 'c3', 'c2'], ['c1']]);
    expect(prependComment(once, comment(4))).toBe(once);
  });

  it('removes a comment wherever it is', () => {
    const data = list([[comment(3), comment(2)], [comment(1)]]);
    expect(ids(removeComment(data, 'c1'))).toEqual([['c3', 'c2'], []]);
  });

  it("moves a comment's replyCount, never below 0", () => {
    const data = list([[comment(1, { replyCount: 2 })]]);
    expect(flatten(bumpReplyCount(data, 'c1', 1))[0]?.replyCount).toBe(3);
    expect(flatten(bumpReplyCount(data, 'c1', -5))[0]?.replyCount).toBe(0);
    expect(flatten(bumpReplyCount(data, 'other', 1))[0]?.replyCount).toBe(2);
  });
});

describe('own replies', () => {
  const r = (n: number) => comment(n, { parentId: 'c0' });

  it('appends a reply at the end when every page is loaded, once', () => {
    const data = list([[r(1), r(2)], [r(3)]]);
    expect(isFullyLoaded(data)).toBe(true);
    const once = appendReply(data, r(4));
    expect(ids(once)).toEqual([
      ['c1', 'c2'],
      ['c3', 'c4'],
    ]);
    expect(appendReply(once, r(4))).toBe(once);
  });

  it('leaves the list alone while pages are still unloaded (never out of order)', () => {
    const data = list([[r(1), r(2)]], 'more');
    expect(isFullyLoaded(data)).toBe(false);
    expect(appendReply(data, r(9))).toBe(data);
  });

  it('shows an own reply aside until paging reaches it, then only once', () => {
    const own = [r(9)];
    const firstPage = list([[r(1), r(2)]], 'more');
    expect(mergeOwnReplies(flatten(firstPage), own).map((c) => c.id)).toEqual(['c9']);

    const reached = list([
      [r(1), r(2)],
      [r(3), r(9)],
    ]);
    expect(mergeOwnReplies(flatten(reached), own)).toEqual([]);
  });

  it('never shows an older reply twice', () => {
    const loaded = [r(1), r(2)];
    expect(mergeOwnReplies(loaded, [r(2), r(7)]).map((c) => c.id)).toEqual(['c7']);
  });

  it('treats a list that was never loaded as not fully loaded', () => {
    expect(isFullyLoaded(undefined)).toBe(false);
  });
});
