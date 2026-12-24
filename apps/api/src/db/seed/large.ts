// `pnpm db:seed:large`: replaces ALL data in your local database with a large synthetic dataset
// for performance work (feed and search benchmarks, EXPLAIN ANALYZE, load tests).
//
//   pnpm db:seed:large                                  10,000 users, 100,000 posts (default)
//   pnpm db:seed:large --posts 1000000                  ten times the posts (Phase 9, with the
//                                                       four zero options below: pnpm bench:feed)
//   pnpm db:seed:large --users 2000 --posts 20000       a quick one
//   pnpm db:seed:large --busy-comments 0 --busy-replies 0    no busy post (Phase 7 measurements)
//   pnpm db:seed:large --likes-per-post 0 --comments-per-post 0 --busy-comments 0 --busy-replies 0
//                                                       posts and follows only
//
// Every row is generated INSIDE Postgres with generate_series(): one INSERT ... SELECT per table,
// instead of sending millions of rows from Node one by one. The counter triggers stay on: they run
// once per statement and apply aggregated updates, so they cost seconds, not hours.
//
// The script prints how long each step took and how big each table became. Those numbers are
// measurements of YOUR machine; record them, don't quote someone else's.
import { sql } from 'drizzle-orm';
import { parseArgs } from 'node:util';
import { logger } from '../../lib/logger';
import { createDatabase } from '../client';
import { findCounterDrift } from '../counter-drift';
import { SKILLS } from './dev-data';
import { SEED_PASSWORD_HASH, assertLocalDevelopmentDatabase } from './guard';
import { emptyAllTables } from './wipe';

const { values: args } = parseArgs({
  options: {
    users: { type: 'string', default: '10000' },
    posts: { type: 'string', default: '100000' },
    'follows-per-user': { type: 'string', default: '50' },
    'likes-per-post': { type: 'string', default: '3' },
    'comments-per-post': { type: 'string', default: '1' },
    // Phase 7: one busy post, for measuring the comment lists (docs/database.md).
    'busy-comments': { type: 'string', default: '5000' },
    'busy-replies': { type: 'string', default: '2000' },
  },
});

function positiveInt(name: string, raw: string): number {
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) throw new Error(`--${name} must be a whole number`);
  return value;
}

const config = {
  users: positiveInt('users', args.users),
  posts: positiveInt('posts', args.posts),
  followsPerUser: positiveInt('follows-per-user', args['follows-per-user']),
  likesPerPost: positiveInt('likes-per-post', args['likes-per-post']),
  commentsPerPost: positiveInt('comments-per-post', args['comments-per-post']),
  busyComments: positiveInt('busy-comments', args['busy-comments']),
  busyReplies: positiveInt('busy-replies', args['busy-replies']),
};
if (config.busyReplies > 0 && config.busyComments === 0) {
  throw new Error('--busy-replies needs --busy-comments: the replies answer one of those comments');
}
if (config.users < 2) throw new Error('--users must be at least 2');

const target = assertLocalDevelopmentDatabase();
// No statement timeout: single statements here insert millions of rows on purpose.
const { pool, db } = createDatabase({ maxConnections: 1, statementTimeoutMs: 0 });

/** Runs one step and logs how long it took (wall-clock, on this machine). */
async function step(label: string, work: () => Promise<unknown>): Promise<void> {
  const started = performance.now();
  await work();
  const seconds = ((performance.now() - started) / 1000).toFixed(1);
  logger.info(`${label.padEnd(44)} ${seconds.padStart(7)} s`);
}

const startedAt = performance.now();
logger.info({ config }, `Generating a large dataset in ${target}`);

try {
  await step('Empty all tables', () => db.transaction(emptyAllTables));

  await step('Skills', () =>
    db.execute(sql`
      INSERT INTO skills (name, slug)
      SELECT name, slug
      FROM jsonb_to_recordset(${JSON.stringify(SKILLS.map(([name, slug]) => ({ name, slug })))}::jsonb)
           AS s(name text, slug text)
    `),
  );

  await step(`Users (${config.users.toLocaleString('en-US')}) + profiles`, async () => {
    await db.execute(sql`
      INSERT INTO users (email, username, name, password_hash, created_at)
      SELECT 'load-user-' || g || '@example.com', 'load-user-' || g, 'Load Test User ' || g,
             ${SEED_PASSWORD_HASH}, now() - random() * interval '730 days'
      FROM generate_series(1, ${config.users}::int) AS g
    `);
    await db.execute(sql`
      INSERT INTO profiles (user_id, headline)
      SELECT id, 'Developer #' || substr(id::text, 1, 8) FROM users
    `);
  });

  // A numbered list of users (1..N), so the steps below can pick users by number.
  // MATERIALIZED: compute it once, then join against it by equality (a cheap hash join).
  const numberedUsers = sql`
    numbered AS MATERIALIZED (SELECT id, row_number() OVER (ORDER BY id)::int AS n FROM users)
  `;

  await step('User skills (3 each)', () =>
    db.execute(sql`
      WITH ${numberedUsers},
      skill_list AS MATERIALIZED (
        SELECT id, row_number() OVER (ORDER BY slug)::int - 1 AS k, count(*) OVER ()::int AS total
        FROM skills
      )
      INSERT INTO user_skills (user_id, skill_id, position)
      SELECT u.id, s.id, p.position
      FROM numbered u
      CROSS JOIN generate_series(0, 2) AS p(position)
      JOIN skill_list s ON s.k = (u.n * 7 + p.position * 5) % s.total
    `),
  );

  // Who follows whom. Real social graphs are skewed: a few accounts have most of the followers.
  // power(random(), 3) piles the picks up near user #1, so low-numbered users become "popular".
  await step(`Follows (~${config.followsPerUser} per user)`, () =>
    db.execute(sql`
      WITH ${numberedUsers},
      picks AS MATERIALIZED (
        SELECT u.n AS follower_n,
               1 + floor(power(random(), 3) * ${config.users}::int)::int AS followee_n
        FROM numbered u CROSS JOIN generate_series(1, ${config.followsPerUser}::int)
      )
      INSERT INTO follows (follower_id, followee_id, created_at)
      SELECT f.id, t.id, now() - random() * interval '365 days'
      FROM picks p
      JOIN numbered f ON f.n = p.follower_n
      JOIN numbered t ON t.n = p.followee_n
      WHERE f.id <> t.id
      ON CONFLICT DO NOTHING
    `),
  );

  // Posts, spread over the last year. Active users post more (power(random(), 2) skew).
  // The text is built from a small vocabulary, so full-text search has real words to find.
  await step(`Posts (${config.posts.toLocaleString('en-US')})`, () =>
    db.execute(sql`
      WITH ${numberedUsers},
      picks AS MATERIALIZED (
        SELECT g, 1 + floor(power(random(), 2) * ${config.users}::int)::int AS author_n
        FROM generate_series(1, ${config.posts}::int) AS g
      )
      INSERT INTO posts (author_id, content, created_at)
      SELECT u.id,
             (ARRAY['Shipped', 'Debugging', 'Refactoring', 'Benchmarking', 'Learning', 'Reviewing'])[1 + g % 6]
             || ' ' ||
             (ARRAY['a Postgres query', 'React hooks', 'a Rust CLI', 'Docker builds', 'TypeScript generics',
                    'a Go service', 'Redis caching', 'a Python notebook', 'GraphQL resolvers', 'Kubernetes manifests'])[1 + (g / 6) % 10]
             || ' today. ' ||
             (ARRAY['Lessons learned below.', 'Thread incoming.', 'Any tips?', 'Pairing tomorrow.', 'Notes in my blog.'])[1 + (g / 60) % 5]
             || ' #' || g,
             now() - random() * interval '365 days'
      FROM picks p JOIN numbered u ON u.n = p.author_n
    `),
  );

  await step(`Likes (~${config.likesPerPost} per post)`, () =>
    db.execute(sql`
      WITH ${numberedUsers},
      picks AS MATERIALIZED (
        SELECT p.id AS post_id, p.created_at,
               1 + floor(random() * ${config.users}::int)::int AS user_n
        FROM posts p CROSS JOIN generate_series(1, ${config.likesPerPost}::int)
      )
      INSERT INTO post_likes (user_id, post_id, created_at)
      SELECT u.id, k.post_id, least(now(), k.created_at + random() * interval '3 days')
      FROM picks k JOIN numbered u ON u.n = k.user_n
      ON CONFLICT DO NOTHING
    `),
  );

  await step(`Comments (~${config.commentsPerPost} per post)`, () =>
    db.execute(sql`
      WITH ${numberedUsers},
      picks AS MATERIALIZED (
        SELECT p.id AS post_id, p.created_at,
               1 + floor(random() * ${config.users}::int)::int AS user_n
        FROM posts p CROSS JOIN generate_series(1, ${config.commentsPerPost}::int)
      )
      INSERT INTO comments (post_id, author_id, content, created_at)
      SELECT k.post_id, u.id, 'Great point, thanks for sharing!',
             least(now(), k.created_at + random() * interval '3 days')
      FROM picks k JOIN numbered u ON u.n = k.user_n
    `),
  );

  // One busy post (Phase 7): the oldest post gets thousands of top-level comments spread over its
  // whole life, and one of its OLD comments gets an active thread whose replies are newer than
  // about 90% of the top-level comments. The newest-first scan of the post's comments
  // (comments_post_created_idx, which holds replies too) then has to step over those replies:
  // the worst case the measurements in docs/database.md look at.
  let busy: { post_id: string; comment_id: string | null } | undefined;
  if (config.busyComments > 0) {
    await step(
      `Busy post: ${config.busyComments} comments, ${config.busyReplies} replies`,
      async () => {
        await db.execute(sql`
        WITH ${numberedUsers},
        busy AS (SELECT id, created_at FROM posts ORDER BY created_at, id LIMIT 1)
        INSERT INTO comments (post_id, author_id, content, created_at)
        SELECT b.id, u.id, 'Comment ' || g || ' on a busy thread.',
               b.created_at + (now() - b.created_at) * random()
        FROM busy b CROSS JOIN generate_series(1, ${config.busyComments}::int) AS g
        JOIN numbered u ON u.n = 1 + (g * 7919) % ${config.users}::int
      `);
        const { rows } = await db.execute<{ post_id: string; comment_id: string | null }>(sql`
        WITH busy AS (SELECT id FROM posts ORDER BY created_at, id LIMIT 1)
        SELECT b.id AS post_id,
               (SELECT c.id FROM comments c
                 WHERE c.post_id = b.id AND c.parent_id IS NULL
                 ORDER BY c.created_at, c.id OFFSET ${Math.floor(config.busyComments / 10)} LIMIT 1
               ) AS comment_id
        FROM busy b
      `);
        busy = rows[0];
        if (config.busyReplies > 0 && busy?.comment_id) {
          await db.execute(sql`
          WITH ${numberedUsers},
          parent AS (SELECT c.id, c.post_id, p.created_at AS post_created_at
                       FROM comments c JOIN posts p ON p.id = c.post_id
                      WHERE c.id = ${busy.comment_id})
          INSERT INTO comments (post_id, author_id, parent_id, content, created_at)
          SELECT pa.post_id, u.id, pa.id, 'Reply ' || g || ' in an active thread.',
                 now() - (now() - pa.post_created_at) * 0.1 * random()
          FROM parent pa CROSS JOIN generate_series(1, ${config.busyReplies}::int) AS g
          JOIN numbered u ON u.n = 1 + (g * 104729) % ${config.users}::int
        `);
        }
      },
    );
  }

  // Linked GitHub accounts (Phase 5), for EXPLAIN of the profile read with its GitHub part:
  // every 10th user, 30 repositories each, some featured, forks and archived among them. Logins use
  // a double hyphen, which GitHub never allows, so no link can point at a real person.
  await step('GitHub accounts (every 10th user) + 30 repos each', async () => {
    await db.execute(sql`
      WITH ${numberedUsers}
      INSERT INTO github_accounts (user_id, github_user_id, login, sync_status, last_synced_at)
      SELECT id, 900000000 + n, 'devconnect--load-' || n, 'ok', now() - random() * interval '7 days'
      FROM numbered WHERE n % 10 = 0
    `);
    await db.execute(sql`
      INSERT INTO github_repositories
        (user_id, github_repo_id, name, description, html_url, language, stargazers_count,
         forks_count, is_fork, is_archived, is_pinned, pushed_at)
      SELECT a.user_id, a.github_user_id::bigint * 100 + r, 'repo-' || r,
             'Generated repository ' || r || ' for load tests.',
             'https://github.com/' || a.login || '/repo-' || r,
             (ARRAY['TypeScript', 'Go', 'Rust', 'Python', 'SQL'])[1 + r % 5],
             floor(power(random(), 3) * 500)::int, floor(random() * 20)::int,
             r % 7 = 0, r % 11 = 0, r <= 2, now() - random() * interval '700 days'
      FROM github_accounts a CROSS JOIN generate_series(1, 30) AS r
    `);
  });

  // Every counter update above wrote a new version of a post/user row (that's how Postgres's MVCC
  // works: the old version stays until VACUUM removes it). VACUUM cleans those up and marks pages
  // all-visible (which index-only scans need); ANALYZE refreshes the planner's statistics. Without
  // this, EXPLAIN would show plans for a table full of dead rows.
  await step('VACUUM ANALYZE (clean up + statistics)', () => db.execute(sql`VACUUM (ANALYZE)`));

  let driftCount = 0;
  await step('Verify every counter (recount from scratch)', async () => {
    driftCount = (await findCounterDrift(db, 100)).length;
  });
  if (driftCount > 0) throw new Error(`${driftCount}+ counters disagree with a fresh COUNT(*)`);

  const sizes = await db.execute<{ table: string; rows: string; total_size: string }>(sql`
    SELECT c.relname AS "table",
           to_char(c.reltuples::bigint, 'FM999,999,999,999') AS rows,
           pg_size_pretty(pg_total_relation_size(c.oid)) AS total_size
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r'
    ORDER BY pg_total_relation_size(c.oid) DESC
  `);
  // Plain console output for the final summary: it's a table meant for you to read and record.
  console.log(`\nDone in ${((performance.now() - startedAt) / 1000).toFixed(1)} s. Table sizes:`);
  console.table(sizes.rows); // total_size includes the table's indexes
  if (busy) {
    console.log(`Busy post: ${busy.post_id}; its active thread: ${busy.comment_id ?? 'none'}`);
  }
} catch (error) {
  logger.fatal({ err: error }, 'Generating the large dataset failed.');
  process.exitCode = 1;
} finally {
  await pool.end();
}
