import type { PostSearchCursor, PostSearchSort } from '@devconnect/shared';
import { sql, type SQL } from 'drizzle-orm';
import { db } from '../../db/client';
import { AUTHOR_COLUMNS } from '../../db/sql-helpers';
import { POST_COLUMNS, type PostRow } from '../posts/posts.repository';

/**
 * The SQL of the post search (docs/adr/0028), written with Drizzle's `sql` tag: each ${value} is
 * sent as a bound parameter, never pasted into the text.
 */

/**
 * What the person typed, as a tsquery. search_text() is the function the stored words went through
 * too (migration 0009). websearch_to_tsquery never raises a syntax error, and understands "exact
 * phrases", or, and -word.
 */
const tsqueryOf = (q: string) => sql`websearch_to_tsquery('english', search_text(${q}))`;

/**
 * querytree() is the part of a search an index can answer: '' when only common words were typed
 * ("the"), 'T' when there are only words to leave out ("-react").
 */
const canUseIndex = (query: SQL) => sql`querytree(${query}) not in ('', 'T')`;

export type FoundPostRow = PostRow & { score: number };

/**
 * One page of the posts that match, the best or the newest first.
 *
 *  - MATERIALIZED is the point. Without it, "newest first, limit 21" tempts Postgres to walk every
 *    post by date and test each one, which takes seconds when few or none match. With it, the index
 *    finds the matches first, and the cost depends on how many there are.
 *  - The score is ts_rank as a whole number, so a cursor can hold it exactly. It is ranked by
 *    querytree(), the words to find without those to leave out: ts_rank gives every post 0 for
 *    "react -api" itself.
 *  - Newest first is the same query with 0 as everyone's score.
 *  - The text is read for the posts shown only. The score doesn't change unless the post does, so
 *    the keyset neither repeats nor skips a post.
 *
 * Exported for scripts/bench-search.ts, which measures exactly this query.
 */
export function searchPostsQuery(
  q: string,
  sort: PostSearchSort,
  cursor: PostSearchCursor | undefined,
  limit: number,
): SQL {
  const query = tsqueryOf(q);
  const score =
    sort === 'best'
      ? sql`(ts_rank(p.search_vector, querytree(${query})::tsquery) * 1000000)::int`
      : sql`0`;
  const after = cursor
    ? sql`where (score, created_at, id)
              < (${cursor.score}::int, ${cursor.createdAt}::timestamptz, ${cursor.id}::uuid)`
    : sql``;
  return sql`
    with matches as materialized (
      select p.id, p.created_at, ${score} as score
        from posts as p
       where ${canUseIndex(query)} and p.search_vector @@ ${query}
    ), page as (
      select id, score
        from matches
       ${after}
       order by score desc, created_at desc, id desc
       limit ${limit}
    )
    select ${POST_COLUMNS}, ${AUTHOR_COLUMNS}, page.score
      from page
      join posts as p on p.id = page.id
      join users as u on u.id = p.author_id
     order by page.score desc, p.created_at desc, p.id desc
  `;
}

export async function searchPosts(
  q: string,
  sort: PostSearchSort,
  cursor: PostSearchCursor | undefined,
  limit: number,
): Promise<FoundPostRow[]> {
  const { rows } = await db.execute<FoundPostRow>(searchPostsQuery(q, sort, cursor, limit));
  return rows;
}

/** Whether these words can be searched at all; asked only when nothing was found. */
export async function isSearchable(q: string): Promise<boolean> {
  const { rows } = await db.execute<{ searchable: boolean }>(
    sql`select ${canUseIndex(tsqueryOf(q))} as searchable`,
  );
  return rows[0]?.searchable ?? false;
}
