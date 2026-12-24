import { encodePostSearchCursor, type PostSearchQuery } from '@devconnect/shared';
import { type PostList, toPost } from '../posts/posts.service';
import * as repo from './search.repository';

/** The search use cases, free of HTTP. */

export type PostSearchResult = { outcome: 'found'; list: PostList } | { outcome: 'too_general' };

/**
 * One page of matching posts. Too general: the search holds only very common words, or only words to
 * leave out. Asked in a second query, and only when the first page is empty.
 */
export async function searchPosts(input: PostSearchQuery): Promise<PostSearchResult> {
  const { q, sort, cursor, limit } = input;
  const rows = await repo.searchPosts(q, sort, cursor, limit + 1);
  if (rows.length === 0 && !cursor && !(await repo.isSearchable(q))) {
    return { outcome: 'too_general' };
  }
  const shown = rows.slice(0, limit);
  const last = shown.at(-1);
  const nextCursor =
    rows.length > limit && last
      ? encodePostSearchCursor({ score: last.score, createdAt: last.created_at, id: last.id })
      : null;
  return { outcome: 'found', list: { posts: shown.map(toPost), nextCursor } };
}
