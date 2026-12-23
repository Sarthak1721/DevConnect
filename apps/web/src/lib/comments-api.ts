import { type Comment, type CommentPage, commentSchema, listMetaSchema } from '@devconnect/shared';
import type { InfiniteData } from '@tanstack/react-query';
import { z } from 'zod';
import { apiFetch, apiFetchWithMeta } from './api-client';

/**
 * The browser's calls to the comment endpoints (docs/adr/0022), their TanStack Query keys, and
 * the pure functions that keep the cached lists right after the viewer's own change.
 *
 * Comments are public data, keyed ['comments', postId, …] like the post lists.
 */
export const commentKeys = {
  all: ['comments'] as const,
  list: (postId: string) => ['comments', postId] as const,
  replies: (postId: string, commentId: string) =>
    ['comments', postId, 'replies', commentId] as const,
};

/** A list as useInfiniteQuery keeps it: the pages loaded so far, and their cursors. */
export type CommentListData = InfiniteData<CommentPage, string | null>;

const commentList = z.array(commentSchema);

async function fetchPage(path: string, cursor: string | null, signal?: AbortSignal) {
  const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
  const { data, meta } = await apiFetchWithMeta(`${path}${query}`, {
    schema: commentList,
    metaSchema: listMetaSchema,
    signal,
  });
  return { comments: data, nextCursor: meta.nextCursor };
}

/** A post's top-level comments, newest first. */
export function fetchCommentsPage(
  postId: string,
  cursor: string | null,
  signal?: AbortSignal,
): Promise<CommentPage> {
  return fetchPage(`/posts/${postId}/comments`, cursor, signal);
}

/** A top-level comment's replies, oldest first. */
export function fetchRepliesPage(
  commentId: string,
  cursor: string | null,
  signal?: AbortSignal,
): Promise<CommentPage> {
  return fetchPage(`/comments/${commentId}/replies`, cursor, signal);
}

export function createComment(
  postId: string,
  content: string,
  parentId?: string,
): Promise<Comment> {
  return apiFetch(`/posts/${postId}/comments`, {
    method: 'POST',
    body: parentId === undefined ? { content } : { content, parentId },
    auth: true,
    schema: commentSchema,
  });
}

export function deleteComment(id: string): Promise<void> {
  return apiFetch(`/comments/${id}`, { method: 'DELETE', auth: true });
}

// ---------------------------------------------------------------------------------------------
// Cache updates: pure functions (comments-api.test.ts)
// ---------------------------------------------------------------------------------------------

/** Every comment of the loaded pages, in order. */
export function flatten(data: { pages: CommentPage[] } | undefined): Comment[] {
  return data?.pages.flatMap((page) => page.comments) ?? [];
}

/** A new top-level comment on top of the first page (the list is newest first), once. */
export function prependComment(data: CommentListData, comment: Comment): CommentListData {
  const [first, ...rest] = data.pages;
  if (!first || flatten(data).some((existing) => existing.id === comment.id)) return data;
  return { ...data, pages: [{ ...first, comments: [comment, ...first.comments] }, ...rest] };
}

/** True when every page of the list is loaded: nothing after the last page. */
export function isFullyLoaded(data: CommentListData | undefined): boolean {
  return data !== undefined && (data.pages.at(-1)?.nextCursor ?? null) === null;
}

/**
 * A new reply at the end of its comment's replies (oldest first), once. Only when every page is
 * loaded: otherwise its place is on a page not fetched yet, and putting it on the last loaded page
 * would show it out of order. Then the list is returned unchanged, and the caller keeps the reply
 * aside (mergeOwnReplies) until paging reaches it.
 */
export function appendReply(data: CommentListData, reply: Comment): CommentListData {
  if (!isFullyLoaded(data) || flatten(data).some((existing) => existing.id === reply.id)) {
    return data;
  }
  const pages = [...data.pages];
  const last = pages.at(-1);
  if (!last) return data;
  pages[pages.length - 1] = { ...last, comments: [...last.comments, reply] };
  return { ...data, pages };
}

/**
 * The viewer's own new replies that the loaded pages don't show yet: displayed below the list
 * (and "More replies") until paging reaches them, then shown once, in their place.
 */
export function mergeOwnReplies(loaded: readonly Comment[], own: readonly Comment[]): Comment[] {
  const shown = new Set(loaded.map((comment) => comment.id));
  return own.filter((reply) => !shown.has(reply.id));
}

/** A top-level comment's replyCount moved by `delta` (never below 0). */
export function bumpReplyCount(
  data: CommentListData,
  commentId: string,
  delta: number,
): CommentListData {
  return {
    ...data,
    pages: data.pages.map((page) => ({
      ...page,
      comments: page.comments.map((comment) =>
        comment.id === commentId
          ? { ...comment, replyCount: Math.max(0, comment.replyCount + delta) }
          : comment,
      ),
    })),
  };
}

/** A comment removed from every page; the cursors stay valid (they point at other comments). */
export function removeComment(data: CommentListData, id: string): CommentListData {
  return {
    ...data,
    pages: data.pages.map((page) => ({
      ...page,
      comments: page.comments.filter((comment) => comment.id !== id),
    })),
  };
}
