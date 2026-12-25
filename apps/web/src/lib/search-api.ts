import {
  type FoundPerson,
  foundPersonSchema,
  listMetaSchema,
  type PostPage,
  postSchema,
  type PostSearchSort,
} from '@devconnect/shared';
import { z } from 'zod';
import { ApiRequestError, apiFetchWithMeta } from './api-client';
import { matchApiDetails } from './form-errors';

/**
 * The browser's calls to the search endpoints (docs/adr/0028 and 0029), their TanStack Query keys,
 * and what the results page shows. Post searches live under ['posts', …], so an edited or deleted
 * post is right there too (use-post-mutations.ts).
 */
export const searchKeys = {
  allPosts: ['posts', 'search'] as const,
  posts: (sort: PostSearchSort, q: string) => ['posts', 'search', sort, q] as const,
  people: (q: string) => ['people', 'search', q] as const,
};

/** Going back to a search within this time asks the API for nothing. */
export const SEARCH_STALE_MS = 5 * 60_000;

export type PeoplePage = { people: FoundPerson[]; nextCursor: string | null };

export async function fetchPostSearch(
  q: string,
  sort: PostSearchSort,
  cursor: string | null,
  signal?: AbortSignal,
): Promise<PostPage> {
  const query = new URLSearchParams({ q, sort, ...(cursor !== null && { cursor }) });
  const { data, meta } = await apiFetchWithMeta(`/search/posts?${query}`, {
    schema: z.array(postSchema),
    metaSchema: listMetaSchema,
    signal,
  });
  return { posts: data, nextCursor: meta.nextCursor };
}

export async function fetchPeopleSearch(
  q: string,
  cursor: string | null,
  signal?: AbortSignal,
): Promise<PeoplePage> {
  const query = new URLSearchParams({ q, ...(cursor !== null && { cursor }) });
  const { data, meta } = await apiFetchWithMeta(`/search/people?${query}`, {
    schema: z.array(foundPersonSchema),
    metaSchema: listMetaSchema,
    signal,
  });
  return { people: data, nextCursor: meta.nextCursor };
}

/** The pages without a post that an earlier page already shows (it can move between two requests). */
export function withoutRepeatedPosts(pages: readonly PostPage[]): PostPage[] {
  const seen = new Set<string>();
  return pages.map((page) => ({
    ...page,
    posts: page.posts.filter((post) => !seen.has(post.id) && seen.add(post.id)),
  }));
}

/** Read out by screen readers when results arrive: how many are shown, and whether that's all. */
export function resultsSummary(count: number, hasMore: boolean, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many} shown. ${hasMore ? 'There are more.' : "That's all."}`;
}

export type SearchProblem = { message: string; canRetry: boolean };

/** What to say when a search failed, and whether the same search could work later. */
export function searchProblem(error: unknown): SearchProblem {
  if (error instanceof ApiRequestError) {
    if (error.code === 'RATE_LIMITED') {
      const minutes = Math.max(1, Math.ceil((error.retryAfterSeconds ?? 60) / 60));
      return {
        message: `Too many searches. Please try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`,
        canRetry: true,
      };
    }
    const isText = (path: string): path is 'q' => path === 'q';
    const [detail] = matchApiDetails(error.details, isText);
    if (detail) return { message: detail.message, canRetry: false };
  }
  return {
    message: "The search didn't work. DevConnect may be waking up after a quiet spell.",
    canRetry: true,
  };
}
