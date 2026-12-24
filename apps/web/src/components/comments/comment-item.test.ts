import type { Comment } from '@devconnect/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { CommentItem } from './comment-item';
import { CommentsContext } from './comments-context';

// The Server Action module is server-only; this test renders the component, never calls it.
vi.mock('@/lib/actions/refresh-comments', () => ({ refreshComments: vi.fn() }));

const attack = '<script>alert(1)</script>';

function comment(content: string): Comment {
  return {
    id: '01953f2a-7c1e-7b40-9a11-000000000001',
    postId: '01953f2a-7c1e-7b40-9a11-0000000000ff',
    parentId: null,
    author: { username: 'mallory', name: `Mallory ${attack}`, avatarUrl: null },
    content,
    createdAt: '2026-12-19T09:30:00.123Z',
    replyCount: 2,
  };
}

/** Server rendering, as the cached page is made: the session is "loading" there. */
function render(item: Comment): string {
  const context = { postId: item.postId, postAuthor: 'ada', announce: () => undefined };
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client: new QueryClient() },
      createElement(
        CommentsContext,
        { value: context },
        createElement(CommentItem, { comment: item }),
      ),
    ),
  );
}

describe('CommentItem', () => {
  it('escapes markup in the content and the author name', () => {
    const html = render(comment(`${attack}\n\`${attack}\``));

    expect(html).not.toContain('<script>');
    expect(html.match(/&lt;script&gt;alert\(1\)&lt;\/script&gt;/g)).toHaveLength(3);
  });

  it('is an article labelled by its author, with a UTC time', () => {
    const html = render(comment('hello'));

    expect(html).toMatch(
      /<article[^>]*aria-labelledby="comment-01953f2a-7c1e-7b40-9a11-000000000001-author"/,
    );
    expect(html).toContain('id="comment-01953f2a-7c1e-7b40-9a11-000000000001-author"');
    expect(html).toContain('dateTime="2026-12-19T09:30:00.123Z"');
  });

  it('has no Reply or Delete in the cached HTML (they depend on the session)', () => {
    const html = render(comment('hello'));

    expect(html).not.toContain('>Reply<');
    expect(html).not.toContain('>Delete<');
    expect(html).toContain('View 2 replies');
  });
});
