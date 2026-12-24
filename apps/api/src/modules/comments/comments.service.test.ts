import { decodeCursor } from '@devconnect/shared';
import { describe, expect, it } from 'vitest';
import type { CommentRow } from './comments.repository';
import { toComment, toCommentPage } from './comments.service';

function row(n: number, extra: Partial<CommentRow> = {}): CommentRow {
  return {
    id: `01953f2a-7c1e-7b40-9a11-${String(n).padStart(12, '0')}`,
    post_id: '01953f2a-7c1e-7b40-9a11-0000000000ff',
    parent_id: null,
    username: 'ada',
    name: 'Ada Lovelace',
    avatar_url: null,
    content: `comment ${n}`,
    created_at: `2026-12-19T09:30:0${n}.123Z`,
    reply_count: 2,
    ...extra,
  };
}

describe('toComment', () => {
  it('maps the row field by field, and nothing else', () => {
    const withExtraColumn = { ...row(1), author_id: 'secret' } as CommentRow;
    expect(toComment(withExtraColumn)).toEqual({
      id: '01953f2a-7c1e-7b40-9a11-000000000001',
      postId: '01953f2a-7c1e-7b40-9a11-0000000000ff',
      parentId: null,
      author: { username: 'ada', name: 'Ada Lovelace', avatarUrl: null },
      content: 'comment 1',
      createdAt: '2026-12-19T09:30:01.123Z',
      replyCount: 2,
    });
  });
});

describe('toCommentPage', () => {
  it('drops the extra row and points the cursor at the last row shown', () => {
    const page = toCommentPage([row(3), row(2), row(1)], 2);

    expect(page.comments.map((comment) => comment.content)).toEqual(['comment 3', 'comment 2']);
    expect(decodeCursor(page.nextCursor ?? '')).toEqual({
      createdAt: row(2).created_at,
      id: row(2).id,
    });
  });

  it('has no next page when no extra row came back', () => {
    expect(toCommentPage([row(1)], 2).nextCursor).toBeNull();
    expect(toCommentPage([], 20)).toEqual({ comments: [], nextCursor: null });
  });
});
