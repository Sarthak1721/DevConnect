// pnpm bench:likes   (needs `pnpm infra:up` and the API running locally: `pnpm dev`)
//
// Measures what a burst of likes costs, against the local API and database only:
//   A. one busy post: 50 users like the SAME post at once;
//   B. spread out:    50 users like 50 DIFFERENT posts at once.
//
// Why the two: every like fires the statement trigger that adds 1 to posts.like_count, and that
// update locks the post's row (FOR NO KEY UPDATE) until the statement ends. On one post the 50
// inserts queue for that one row lock; on 50 posts nothing waits for anything. The gap between A
// and B is the price of the exact counter (docs/database.md, "Comments and likes").
//
// Each round uses fresh posts, so every PUT is a real insert. A repeated like is
// ON CONFLICT DO NOTHING: no row, no trigger, no lock, which would measure the cheap path instead.
// The script creates its own users and posts (usernames bench-<run>-<n>) and deletes them at the
// end; it touches no other rows. Tokens are signed in-process (as tests/helpers/factories.ts
// does) and never printed.
import { randomBytes, randomUUID } from 'node:crypto';
import { inArray, sql } from 'drizzle-orm';
import { env } from '../src/config/env';
import { createDatabase } from '../src/db/client';
import { findCounterDrift } from '../src/db/counter-drift';
import { posts, profiles, users } from '../src/db/schema';
import { assertLocalDevelopmentDatabase } from '../src/db/seed/guard';
import { signAccessToken } from '../src/modules/auth/tokens';

const USERS = 50;
const ROUNDS = 5;

// Refuses NODE_ENV=production and any database that isn't on this machine (the seeds' guard).
const target = assertLocalDevelopmentDatabase();
// The API it talks to is always the local one; there is no option to point it elsewhere.
const api = `http://localhost:${env.PORT}`;

const { pool, db } = createDatabase({ maxConnections: 2 });
const run = randomBytes(3).toString('hex');

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2
    : (sorted[middle] ?? 0);
}

type Burst = { total: number; median: number; slowest: number };

/** Sends every PUT at once and times each one, plus the whole burst, from this process. */
async function burst(likes: { token: string; postId: string }[]): Promise<Burst> {
  const started = performance.now();
  const durations = await Promise.all(
    likes.map(async ({ token, postId }) => {
      const sent = performance.now();
      const response = await fetch(`${api}/api/v1/posts/${postId}/like`, {
        method: 'PUT',
        headers: { authorization: `Bearer ${token}` },
      });
      await response.arrayBuffer();
      if (response.status !== 201) throw new Error(`PUT like answered ${response.status}`);
      return performance.now() - sent;
    }),
  );
  const total = performance.now() - started;
  return { total, median: median(durations), slowest: Math.max(...durations) };
}

async function createPosts(authorId: string, count: number): Promise<string[]> {
  const rows = await db
    .insert(posts)
    .values(Array.from({ length: count }, (_, n) => ({ authorId, content: `bench ${run} ${n}` })))
    .returning({ id: posts.id });
  return rows.map((row) => row.id);
}

const userIds: string[] = [];
try {
  const health = await fetch(`${api}/api/v1/health/ready`).catch(() => null);
  if (!health?.ok)
    throw new Error(`The local API at ${api} isn't answering: start it with pnpm dev.`);

  const created = await db
    .insert(users)
    .values(
      Array.from({ length: USERS }, (_, n) => ({
        email: `bench-${run}-${n}@example.com`,
        username: `bench-${run}-${n}`,
        name: `Bench ${n}`,
        passwordHash: 'not-a-real-hash',
      })),
    )
    .returning({ id: users.id });
  userIds.push(...created.map((row) => row.id));
  await db.insert(profiles).values(userIds.map((userId) => ({ userId })));
  const tokens = await Promise.all(
    userIds.map((userId) => signAccessToken({ userId, sessionId: randomUUID() })),
  );
  const author = userIds[0] ?? '';

  // Warm-up, not measured: opens the API's pooled database connections and HTTP keep-alive
  // sockets, so round 1 doesn't pay for them.
  const warmUp = await createPosts(author, USERS);
  await burst(tokens.map((token, n) => ({ token, postId: warmUp[n] ?? '' })));

  const results: { round: number; scenario: string; burst: Burst }[] = [];
  for (let round = 1; round <= ROUNDS; round += 1) {
    const [busy = ''] = await createPosts(author, 1);
    results.push({
      round,
      scenario: 'A one post',
      burst: await burst(tokens.map((token) => ({ token, postId: busy }))),
    });

    const spread = await createPosts(author, USERS);
    results.push({
      round,
      scenario: 'B 50 posts',
      burst: await burst(tokens.map((token, n) => ({ token, postId: spread[n] ?? '' }))),
    });

    // The counter must be exact after the burst: 50 likes, 50 in like_count.
    const counted = await db.execute<{ like_count: number }>(
      sql`select like_count from posts where id = ${busy}`,
    );
    if (counted.rows[0]?.like_count !== USERS) throw new Error('like_count is not 50 after round');
  }

  const ms = (value: number) => `${value.toFixed(1)} ms`;
  console.log(`Database ${target}, API ${api}, ${USERS} likes per burst, ${ROUNDS} rounds`);
  console.table(
    results.map(({ round, scenario, burst: b }) => ({
      round,
      scenario,
      'whole burst': ms(b.total),
      'median request': ms(b.median),
      'slowest request': ms(b.slowest),
    })),
  );
  for (const scenario of ['A one post', 'B 50 posts']) {
    const mine = results.filter((result) => result.scenario === scenario);
    console.log(
      `${scenario}: median of ${ROUNDS} rounds: whole burst ${ms(median(mine.map((r) => r.burst.total)))}, ` +
        `slowest request ${ms(median(mine.map((r) => r.burst.slowest)))}`,
    );
  }
  const drift = await findCounterDrift(db);
  console.log(
    `Counter drift after the run: ${drift.length === 0 ? 'none' : JSON.stringify(drift)}`,
  );
} finally {
  // Deleting the bench users removes their posts and likes too (ON DELETE CASCADE).
  if (userIds.length > 0) await db.delete(users).where(inArray(users.id, userIds));
  await pool.end();
}
