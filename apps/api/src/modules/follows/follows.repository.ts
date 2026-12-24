import type { FollowCursor } from '@devconnect/shared';
import { sql, type SQL } from 'drizzle-orm';
import { db } from '../../db/client';
import { avatarUrlOf, iso } from '../../db/sql-helpers';

/**
 * Every SQL statement of the follows module, written with Drizzle's `sql` tag: each ${value} is
 * sent as a bound parameter, never pasted into the text. The follower is always the caller, with
 * the id from the access token.
 *
 * A follow is two autocommit statements, for the reasons given for likes in posts.repository.ts:
 * the counter trigger's locks (here on BOTH users, taken in id order) end with the first
 * statement, and the count has to be read after the trigger has run.
 */

/**
 * Follows the user with this username. True when this call inserted the row; false when it already
 * existed or nobody has this name (readFollowee tells which). Fails with 23514 (follows_not_self)
 * for the caller's own name, and with 23503 when either user is deleted meanwhile.
 */
export async function insertFollow(followerId: string, username: string): Promise<boolean> {
  const { rows } = await db.execute(sql`
    insert into follows (follower_id, followee_id)
    select ${followerId}::uuid, id from users where username = ${username}
    on conflict do nothing
    returning 1
  `);
  return rows.length > 0;
}

/** Unfollows. True when this call deleted a row. */
export async function deleteFollow(followerId: string, username: string): Promise<boolean> {
  const { rows } = await db.execute(sql`
    delete from follows as f
     using users as u
     where u.username = ${username} and f.followee_id = u.id and f.follower_id = ${followerId}
    returning 1
  `);
  return rows.length > 0;
}

export type FolloweeRow = { id: string; follower_count: number };

/** The followed user's stored count (and id, for the log), or undefined if there is no such user. */
export async function readFollowee(username: string): Promise<FolloweeRow | undefined> {
  const { rows } = await db.execute<FolloweeRow>(
    sql`select id, follower_count from users where username = ${username}`,
  );
  return rows[0];
}

// ---------------------------------------------------------------------------------------------
// Follow states
// ---------------------------------------------------------------------------------------------

export type FollowStateRow = {
  username: string;
  following: boolean;
  follows_me: boolean;
  follower_count: number;
  following_count: number;
  post_count: number;
};

/**
 * The viewer's state of up to 50 users in one query, the names bound as ONE text[] parameter (see
 * findPostStates in posts.repository.ts). For each flag Postgres chooses between one lookup per
 * user in follows_pkey and reading the viewer's whole set once, when that set is small: a viewer
 * with thousands of followers gets the lookups. Unknown names simply match no row.
 */
export async function findFollowStates(
  viewerId: string,
  usernames: string[],
): Promise<FollowStateRow[]> {
  const { rows } = await db.execute<FollowStateRow>(sql`
    select u.username, u.follower_count, u.following_count, u.post_count,
           exists (select 1 from follows as f
                    where f.follower_id = ${viewerId} and f.followee_id = u.id) as following,
           exists (select 1 from follows as f
                    where f.follower_id = u.id and f.followee_id = ${viewerId}) as follows_me
      from users as u
     where u.username = any(${sql.param(usernames)}::text[])
  `);
  return rows;
}

// ---------------------------------------------------------------------------------------------
// Lists
// ---------------------------------------------------------------------------------------------

export type FollowUserRow = {
  username: string;
  name: string;
  headline: string | null;
  avatar_url: string | null;
  /** When the follow was made: for the cursor only, never in the response's rows. */
  followed_at: string;
};

/** The id behind a (lower-case) username, for the lists. */
export async function findUserId(username: string): Promise<string | undefined> {
  const { rows } = await db.execute<{ id: string }>(
    sql`select id from users where username = ${username}`,
  );
  return rows[0]?.id;
}

/** The users who follow this one, newest follow first (follows_followee_created_idx). */
export function listFollowers(
  userId: string,
  cursor: FollowCursor | undefined,
  limit: number,
): Promise<FollowUserRow[]> {
  return listFollows(sql`f.followee_id = ${userId}`, sql`f.follower_id`, cursor, limit);
}

/** The users this one follows, newest follow first (follows_follower_created_idx). */
export function listFollowing(
  userId: string,
  cursor: FollowCursor | undefined,
  limit: number,
): Promise<FollowUserRow[]> {
  return listFollows(sql`f.follower_id = ${userId}`, sql`f.followee_id`, cursor, limit);
}

/**
 * Keyset pagination on (created_at, username). The other lists use (created_at, id), but user ids
 * never leave the API, so the cursor can't hold one (docs/adr/0023).
 *
 * `created_at <= $c` is what the index can use: the scan starts at the cursor, however deep. The
 * second condition only drops the rows already shown from the cursor's own millisecond. The rows
 * come out of the index ordered by created_at, so Postgres sorts by username only within
 * equal created_at values (an Incremental Sort) and stops after one page.
 */
async function listFollows(
  where: SQL,
  listedUser: SQL,
  cursor: FollowCursor | undefined,
  limit: number,
): Promise<FollowUserRow[]> {
  const after = cursor
    ? sql`and f.created_at <= ${cursor.createdAt}::timestamptz
          and (f.created_at < ${cursor.createdAt}::timestamptz or u.username < ${cursor.username})`
    : sql``;
  const { rows } = await db.execute<FollowUserRow>(sql`
    select u.username, u.name, p.headline, ${avatarUrlOf(sql`u`)} as avatar_url, ${iso(sql`f.created_at`)} as followed_at
      from follows as f
      join users as u on u.id = ${listedUser}
      left join profiles as p on p.user_id = u.id
     where ${where} ${after}
     order by f.created_at desc, u.username desc
     limit ${limit}
  `);
  return rows;
}
