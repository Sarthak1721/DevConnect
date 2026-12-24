import type { KeysetCursor } from '@devconnect/shared';
import { sql, type SQL } from 'drizzle-orm';
import { db } from '../../db/client';
import { AUTHOR_COLUMNS, iso } from '../../db/sql-helpers';

/**
 * Every SQL statement of the comments module (docs/adr/0022), written with Drizzle's `sql` tag:
 * each ${value} is a bound parameter. The delete rule ("its author or the post's author") is
 * part of the DELETE itself, with the caller's id from the access token.
 */

/** One comment as the database returns it. */
export type CommentRow = {
  id: string;
  post_id: string;
  parent_id: string | null;
  username: string;
  name: string;
  avatar_url: string | null;
  content: string;
  created_at: string;
  reply_count: number;
};

/**
 * The columns of a CommentRow, for a query whose comments are `c` and authors `u`.
 *
 * reply_count is counted per row shown, not stored: at most 50 index lookups per page on
 * comments_parent_created_idx (parent_id, …), and no counter column to keep right (ADR 0022). A
 * reply has no replies, so it counts 0 without a special case.
 */
const COMMENT_COLUMNS = sql`c.id, c.post_id, c.parent_id, c.content,
  ${iso(sql`c.created_at`)} as created_at, ${AUTHOR_COLUMNS},
  (select count(*) from comments as r where r.parent_id = c.id)::int as reply_count`;

/** Whether a post with this id exists (a post's comment list answers 404 otherwise). */
export async function postExists(postId: string): Promise<boolean> {
  const { rows } = await db.execute(sql`select 1 from posts where id = ${postId}`);
  return rows.length > 0;
}

/** Whether this id is a top-level comment (the replies list answers 404 otherwise). */
export async function topLevelCommentExists(id: string): Promise<boolean> {
  const { rows } = await db.execute(
    sql`select 1 from comments where id = ${id} and parent_id is null`,
  );
  return rows.length > 0;
}

/** One comment with its author and reply count, or undefined. */
export async function findComment(id: string): Promise<CommentRow | undefined> {
  const { rows } = await db.execute<CommentRow>(sql`
    select ${COMMENT_COLUMNS}
      from comments as c
      join users as u on u.id = c.author_id
     where c.id = ${id}
  `);
  return rows[0];
}

/**
 * A post's top-level comments, newest first: `limit` rows after `cursor`.
 *
 * Keyset on (created_at, id) descending: comments_post_created_idx (post_id, created_at, id) read
 * backwards, starting right after the previous page. The index also holds the post's replies
 * (deliberately not a partial index: the cascade needs them), so `parent_id is null` is a filter
 * on the rows the scan meets (measured in docs/database.md).
 */
export async function listTopLevel(
  postId: string,
  cursor: KeysetCursor | undefined,
  limit: number,
): Promise<CommentRow[]> {
  const after: SQL = cursor
    ? sql`and (c.created_at, c.id) < (${cursor.createdAt}::timestamptz, ${cursor.id}::uuid)`
    : sql``;
  const { rows } = await db.execute<CommentRow>(sql`
    select ${COMMENT_COLUMNS}
      from comments as c
      join users as u on u.id = c.author_id
     where c.post_id = ${postId} and c.parent_id is null ${after}
     order by c.created_at desc, c.id desc
     limit ${limit}
  `);
  return rows;
}

/**
 * One top-level comment's replies, oldest first (a conversation reads top to bottom): keyset on
 * (created_at, id) ascending, comments_parent_created_idx (parent_id, created_at). The id breaks
 * ties between replies written in the same millisecond.
 */
export async function listReplies(
  parentId: string,
  cursor: KeysetCursor | undefined,
  limit: number,
): Promise<CommentRow[]> {
  const after: SQL = cursor
    ? sql`and (c.created_at, c.id) > (${cursor.createdAt}::timestamptz, ${cursor.id}::uuid)`
    : sql``;
  const { rows } = await db.execute<CommentRow>(sql`
    select ${COMMENT_COLUMNS}
      from comments as c
      join users as u on u.id = c.author_id
     where c.parent_id = ${parentId} ${after}
     order by c.created_at, c.id
     limit ${limit}
  `);
  return rows;
}

/**
 * Creates a comment (parentId null) or a reply, and returns it with its author. The database
 * checks everything that involves other rows, in one statement:
 *  - the post exists (comments_post_id_posts_id_fk, 23503);
 *  - the author exists (comments_author_id_users_id_fk, 23503);
 *  - the parent exists ON THIS POST (comments_parent_same_post_fk, 23503);
 *  - the parent is itself a top-level comment (BEFORE INSERT trigger, 23514
 *    comments_one_reply_level). It runs before the foreign keys are checked.
 */
export async function insertComment(
  postId: string,
  authorId: string,
  parentId: string | null,
  content: string,
): Promise<CommentRow> {
  const { rows } = await db.execute<CommentRow>(sql`
    with c as (
      insert into comments (post_id, author_id, parent_id, content)
      values (${postId}, ${authorId}, ${parentId}, ${content})
      returning id, post_id, author_id, parent_id, content, created_at
    )
    select c.id, c.post_id, c.parent_id, c.content, ${iso(sql`c.created_at`)} as created_at,
           ${AUTHOR_COLUMNS}, 0 as reply_count
      from c join users as u on u.id = c.author_id
  `);
  const row = rows[0];
  if (!row) throw new Error('INSERT … RETURNING returned no row');
  return row;
}

/**
 * Deletes a comment if the caller wrote it OR wrote the post it's on: the rule is inside the
 * statement, so no check-then-delete race. The composite foreign key cascades to the comment's
 * replies, and the statement-level trigger lowers posts.comment_count by all of them.
 * Returns undefined when no row matched (unknown id, or not the caller's to delete).
 */
export async function deleteComment(
  id: string,
  userId: string,
): Promise<{ postId: string; byPostAuthor: boolean } | undefined> {
  const { rows } = await db.execute<{ post_id: string; by_post_author: boolean }>(sql`
    delete from comments as c
     using posts as p
     where c.id = ${id}
       and p.id = c.post_id
       and (c.author_id = ${userId} or p.author_id = ${userId})
    returning c.post_id, (c.author_id <> ${userId}) as by_post_author
  `);
  const row = rows[0];
  return row && { postId: row.post_id, byPostAuthor: row.by_post_author };
}
