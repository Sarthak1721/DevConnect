import type { KeysetCursor } from '@devconnect/shared';
import { sql, type SQL } from 'drizzle-orm';
import { db } from '../../db/client';

/**
 * Every SQL statement of the posts module, written with Drizzle's `sql` tag: each ${value} is
 * sent as a bound parameter, never pasted into the text. Ownership is part of every write's
 * WHERE clause (`author_id = ${userId}`), with the caller's id from the access token.
 *
 * Timestamps are formatted by Postgres, in UTC with milliseconds, so the ISO string the client
 * sees, the cursor built from it and the timestamptz(3) column agree to the millisecond.
 */

/** One post as the database returns it (raw SQL rows keep the database's column names). */
export type PostRow = {
  id: string;
  username: string;
  name: string;
  content: string;
  created_at: string;
  edited_at: string | null;
  like_count: number;
  comment_count: number;
};

const iso = (column: SQL) =>
  sql`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

/** The post columns of a PostRow, for a query whose posts are called `p`. */
const POST_COLUMNS = sql`p.id, p.content, ${iso(sql`p.created_at`)} as created_at,
  ${iso(sql`p.edited_at`)} as edited_at, p.like_count, p.comment_count`;

/** What the CTEs of the writes return: the columns POST_COLUMNS reads, never search_vector. */
const RETURNED = sql`id, author_id, content, created_at, edited_at, like_count, comment_count`;

/** "After this cursor" in the lists' (created_at DESC, id DESC) order, or nothing on page 1. */
function after(cursor: KeysetCursor | undefined): SQL {
  return cursor
    ? sql`and (p.created_at, p.id) < (${cursor.createdAt}::timestamptz, ${cursor.id}::uuid)`
    : sql``;
}

/** One post with its author, or undefined. */
export async function findPost(id: string): Promise<PostRow | undefined> {
  const { rows } = await db.execute<PostRow>(sql`
    select ${POST_COLUMNS}, u.username, u.name
      from posts as p
      join users as u on u.id = p.author_id
     where p.id = ${id}
  `);
  return rows[0];
}

/**
 * The latest posts from everyone, newest first: `limit` rows after `cursor`.
 *
 * Keyset pagination on posts_created_idx (created_at DESC, id DESC): the row comparison
 * `(created_at, id) < (…)` starts the scan right after the previous page, however deep, instead
 * of reading and discarding the rows before it (OFFSET). The id breaks ties between posts created
 * in the same millisecond, so none is skipped or shown twice.
 */
export async function listLatestPosts(
  cursor: KeysetCursor | undefined,
  limit: number,
): Promise<PostRow[]> {
  const { rows } = await db.execute<PostRow>(sql`
    select ${POST_COLUMNS}, u.username, u.name
      from posts as p
      join users as u on u.id = p.author_id
     where true ${after(cursor)}
     order by p.created_at desc, p.id desc
     limit ${limit}
  `);
  return rows;
}

export type AuthorRow = { id: string; username: string; name: string };

/** The user with this (lower-case) username, for their post list. */
export async function findAuthorByUsername(username: string): Promise<AuthorRow | undefined> {
  const { rows } = await db.execute<AuthorRow>(
    sql`select id, username, name from users where username = ${username}`,
  );
  return rows[0];
}

/**
 * One author's posts, newest first (posts_author_created_idx). The author's name comes from
 * findAuthorByUsername, so no join.
 */
export async function listAuthorPosts(
  author: AuthorRow,
  cursor: KeysetCursor | undefined,
  limit: number,
): Promise<PostRow[]> {
  const { rows } = await db.execute<Omit<PostRow, 'username' | 'name'>>(sql`
    select ${POST_COLUMNS}
      from posts as p
     where p.author_id = ${author.id} ${after(cursor)}
     order by p.created_at desc, p.id desc
     limit ${limit}
  `);
  return rows.map((row) => ({ ...row, username: author.username, name: author.name }));
}

// ---------------------------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------------------------

/** Creates a post and returns it with its author. Fails with 23503 if the user is gone. */
export async function insertPost(authorId: string, content: string): Promise<PostRow> {
  const { rows } = await db.execute<PostRow>(sql`
    with p as (
      insert into posts (author_id, content) values (${authorId}, ${content})
      returning ${RETURNED}
    )
    select ${POST_COLUMNS}, u.username, u.name
      from p join users as u on u.id = p.author_id
  `);
  const row = rows[0];
  if (!row) throw new Error('INSERT … RETURNING returned no row');
  return row;
}

/**
 * Saves new content, only if the post is the caller's AND still at the version the editor loaded
 * (docs/adr/0020). One statement, so nothing can change in between:
 *
 *  - `edited_at IS NOT DISTINCT FROM $expected` is the precondition. IS NOT DISTINCT FROM treats
 *    two NULLs as equal ("never edited" matches "never edited"), which `=` doesn't.
 *  - In SET, `content` on the right-hand side is the old value, so a save that changes nothing
 *    keeps edited_at; updated_at changes on every write.
 *  - edited_at is the version, so it must change on every real edit: greatest(now(), previous +
 *    1 ms) still grows if two edits land in the same millisecond or the clock steps back.
 *    GREATEST ignores NULLs, so a first edit gets now().
 *  - updated_at is set here because Drizzle's $onUpdate only runs in its query builder.
 *
 * Returns the saved post, or undefined when no row matched (see postExists).
 */
export async function updatePostContent(
  id: string,
  userId: string,
  content: string,
  expectedEditedAt: string | null,
): Promise<{ post: PostRow; changed: boolean } | undefined> {
  const { rows } = await db.execute<PostRow & { changed: boolean }>(sql`
    with p as (
      update posts
         set content = ${content},
             edited_at = case when content is distinct from ${content}
                              then greatest(now(), edited_at + interval '1 millisecond')
                              else edited_at end,
             updated_at = now()
       where id = ${id}
         and author_id = ${userId}
         and edited_at is not distinct from ${expectedEditedAt}::timestamptz
      returning ${RETURNED}, (edited_at is distinct from ${expectedEditedAt}::timestamptz) as changed
    )
    select ${POST_COLUMNS}, p.changed, u.username, u.name
      from p join users as u on u.id = p.author_id
  `);
  const row = rows[0];
  if (!row) return undefined;
  const { changed, ...post } = row;
  return { post, changed };
}

/** Whether this post exists and belongs to this user: tells a 409 from a 404 after an update. */
export async function postExists(id: string, userId: string): Promise<boolean> {
  const { rows } = await db.execute(
    sql`select 1 from posts where id = ${id} and author_id = ${userId}`,
  );
  return rows.length > 0;
}

/**
 * Deletes the caller's post. The foreign keys cascade to its likes and comments, and the
 * statement-level trigger lowers users.post_count. False when no row matched.
 */
export async function deletePost(id: string, userId: string): Promise<boolean> {
  const { rows } = await db.execute(
    sql`delete from posts where id = ${id} and author_id = ${userId} returning id`,
  );
  return rows.length > 0;
}
