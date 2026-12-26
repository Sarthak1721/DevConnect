import { eq, sql } from 'drizzle-orm';
import { expect, vi } from 'vitest';
import { db } from '../../src/db/client';
import { posts, users } from '../../src/db/schema';
import { findPgError } from '../../src/lib/pg-errors';
import { resetRateLimits } from '../../src/lib/rate-limit';
import { redis } from '../../src/lib/redis';

/**
 * Empties every table before each test, so tests can't affect each other.
 * TRUNCATE is far faster than DELETE (it drops the data files instead of removing rows one by
 * one). users and skills are the roots; CASCADE empties every table that references them.
 * unattached_images references nothing (on purpose), so it's named.
 */
export async function resetDatabase(): Promise<void> {
  await db.execute(sql`TRUNCATE users, skills, unattached_images CASCADE`);
}

/** Empties the test Redis database and the limiter's memory, so no test inherits another's attempts. */
export async function resetRedis(): Promise<void> {
  await redis.flushDb();
  resetRateLimits();
}

/**
 * Asserts that a query is rejected by the database with a specific error: the SQLSTATE code
 * (e.g. 23505 = unique violation) and the name of the constraint that refused it.
 */
export async function expectDbError(
  query: PromiseLike<unknown>,
  expected: { code: string; constraint: string },
): Promise<void> {
  let thrown: unknown;
  try {
    await query;
  } catch (error) {
    thrown = error;
  }
  expect(thrown, 'expected the database to reject this query').toBeDefined();
  const pgError = findPgError(thrown);
  expect({ code: pgError?.code, constraint: pgError?.constraint }).toEqual(expected);
}

/**
 * Waits until a query on this database stands still because of a lock. For tests about two requests at
 * the same moment: hold the row in an open transaction, send the other request, wait for this, commit.
 * Then it's certain that the second one met the first, however slow the computer is.
 */
export async function waitForLock(): Promise<void> {
  await vi.waitFor(
    async () => {
      const { rows } = await db.execute(sql`
        select 1 from pg_stat_activity
         where datname = current_database() and wait_event_type = 'Lock'
      `);
      expect(rows.length, 'queries that wait for a lock').toBeGreaterThan(0);
    },
    { timeout: 4_000, interval: 20 },
  );
}

/** Current counters of one post. */
export async function postCounts(postId: string) {
  const [row] = await db
    .select({ likeCount: posts.likeCount, commentCount: posts.commentCount })
    .from(posts)
    .where(eq(posts.id, postId));
  return row;
}

/** Current counters of one user. */
export async function userCounts(userId: string) {
  const [row] = await db
    .select({
      followerCount: users.followerCount,
      followingCount: users.followingCount,
      postCount: users.postCount,
    })
    .from(users)
    .where(eq(users.id, userId));
  return row;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Runs `test` while a trigger makes every INSERT or UPDATE of `userId`'s rows in `table` fail, to
 * prove that a multi-statement write is one transaction (all or nothing). The trigger only fires
 * for that user (WHEN), and is dropped in `finally`, so a failing assertion can't leave it behind
 * for the next test.
 */
export async function withFailingWrites(
  table: 'profiles' | 'user_skills',
  userId: string,
  test: () => Promise<void>,
): Promise<void> {
  // DDL can't take bind parameters, so the id is written into the statement: check it's a UUID.
  if (!UUID.test(userId)) throw new Error(`Not a UUID: ${userId}`);
  await db.execute(
    sql.raw(`create function test_fail_writes() returns trigger language plpgsql as $$
      begin raise exception 'simulated failure for the test'; end $$`),
  );
  try {
    await db.execute(
      sql.raw(`create trigger test_fail_writes before insert or update on ${table}
        for each row when (new.user_id = '${userId}') execute function test_fail_writes()`),
    );
    await test();
  } finally {
    // CASCADE drops the trigger with the function.
    await db.execute(sql.raw('drop function if exists test_fail_writes() cascade'));
  }
}
