import { type Post, listMetaSchema, type PostPage, postSchema } from '@devconnect/shared';
import type { InfiniteData, QueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiFetch, apiFetchWithMeta } from './api-client';

/**
 * The browser's calls to the post endpoints, their TanStack Query keys, and the functions that
 * keep cached lists right after the author's own change.
 *
 * These lists are public data, keyed ['posts', …] (not ['me', userId, …]): the same for everyone.
 * The query cache is still cleared when the signed-in user changes (lib/query-client.ts).
 */
export const postKeys = {
  all: ['posts'] as const,
  latest: () => ['posts', 'latest'] as const,
  byUser: (username: string) => ['posts', 'user', username.toLowerCase()] as const,
};

/** A list as TanStack's useInfiniteQuery keeps it: the pages loaded so far, and their cursors. */
export type PostListData = InfiniteData<PostPage, string | null>;

const postList = z.array(postSchema);

/** One page of a post list. `auth`: for a private list (the feed, lib/feed-api.ts). */
export async function fetchPage(
  path: string,
  cursor: string | null,
  signal?: AbortSignal,
  { auth = false }: { auth?: boolean } = {},
): Promise<PostPage> {
  const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
  const { data, meta } = await apiFetchWithMeta(`${path}${query}`, {
    schema: postList,
    metaSchema: listMetaSchema,
    auth,
    signal,
  });
  return { posts: data, nextCursor: meta.nextCursor };
}

export function fetchLatestPage(cursor: string | null, signal?: AbortSignal): Promise<PostPage> {
  return fetchPage('/posts', cursor, signal);
}

export function fetchUserPage(
  username: string,
  cursor: string | null,
  signal?: AbortSignal,
): Promise<PostPage> {
  return fetchPage(`/users/${encodeURIComponent(username)}/posts`, cursor, signal);
}

export function fetchPost(id: string): Promise<Post> {
  return apiFetch(`/posts/${id}`, { schema: postSchema });
}

export function createPost(content: string): Promise<Post> {
  return apiFetch('/posts', { method: 'POST', body: { content }, auth: true, schema: postSchema });
}

/** expectedEditedAt: the editedAt the editor loaded; a newer edit answers 409 EDIT_CONFLICT. */
export function updatePost(
  id: string,
  content: string,
  expectedEditedAt: string | null,
): Promise<Post> {
  return apiFetch(`/posts/${id}`, {
    method: 'PATCH',
    body: { content, expectedEditedAt },
    auth: true,
    schema: postSchema,
  });
}

export function deletePost(id: string): Promise<void> {
  return apiFetch(`/posts/${id}`, { method: 'DELETE', auth: true });
}

// ---------------------------------------------------------------------------------------------
// Cache updates: pure functions, so they're easy to test (lib/posts-api.test.ts)
// ---------------------------------------------------------------------------------------------

/** The new post on top of the first page (the list is newest first). */
export function prependPost(data: PostListData, post: Post): PostListData {
  const [first, ...rest] = data.pages;
  if (!first) return data;
  if (first.posts.some((existing) => existing.id === post.id)) return data;
  return { ...data, pages: [{ ...first, posts: [post, ...first.posts] }, ...rest] };
}

/**
 * The author's own new post, on top of the cached public lists it belongs to. Only a list that is
 * cached gets it: one that isn't loaded yet starts from the server's first page, which
 * refreshPostPages expires after a create, so it comes fresh.
 */
export function addOwnPost(queryClient: QueryClient, post: Post): void {
  for (const key of [postKeys.latest(), postKeys.byUser(post.author.username)]) {
    if (queryClient.getQueryData<PostListData>(key)) {
      queryClient.setQueryData<PostListData>(key, (data) => data && prependPost(data, post));
    }
  }
}

/** The post replaced wherever it appears. */
export function replacePost(data: PostListData, post: Post): PostListData {
  return {
    ...data,
    pages: data.pages.map((page) => ({
      ...page,
      posts: page.posts.map((existing) => (existing.id === post.id ? post : existing)),
    })),
  };
}

/** The post removed from every page; the cursors stay valid (they point at other posts). */
export function removePost(data: PostListData, id: string): PostListData {
  return {
    ...data,
    pages: data.pages.map((page) => ({
      ...page,
      posts: page.posts.filter((existing) => existing.id !== id),
    })),
  };
}
