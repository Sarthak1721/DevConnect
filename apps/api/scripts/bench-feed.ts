// pnpm bench:feed   (needs `pnpm infra:up` and a large dataset: `pnpm db:seed:large`)
//
// Compares two ways to write the personalized feed's query (docs/adr/0024), on the local database:
//   A. semi-join: posts whose author is IN the people the viewer follows;
//   B. LATERAL:   the newest posts of each followed author, then the newest of those.
//
// Seven viewers, because each variant has its own worst case. The seeded data provides the typical
// one; the script creates the others, and the authors who rarely post, itself. That way they are the
// same on every dataset: a seeded "quiet" author posts ten times more at 1,000,000 posts, which
// would hide how a variant grows.
//
// The client-timed median is the number to compare. EXPLAIN shows the plan and the pages read
// (buffers); its own timing adds a cost per row and loop, which counts against B's many loops.
//
// Everything the script creates belongs to users named bench-feed-…, deleted at the end. A killed
// script never gets there, so it first deletes what an earlier run left behind.
import { sql, type SQL } from 'drizzle-orm';
import { createDatabase } from '../src/db/client';
import { findCounterDrift } from '../src/db/counter-drift';
import { assertLocalDevelopmentDatabase } from '../src/db/seed/guard';
import { iso } from '../src/db/sql-helpers';

const RUNS = 5;
const LIMIT = 21; // a page of 20 plus the row that says whether another page exists
const DEEP = 2000;
const PREFIX = 'bench-feed-';

type Cursor = { createdAt: string; id: string };
type Variant = 'A' | 'B';
type Viewer = { name: string; id: string; cursor?: Cursor };

// ---------------------------------------------------------------------------------------------
// The two variants: the same outer query, and two ways to find the page's ids
// ---------------------------------------------------------------------------------------------

/** The ids come first and only the rows shown are read in full, instead of every candidate's. */
function withRows(page: SQL): SQL {
  return sql`
    with page as (${page})
    select p.id, p.content, ${iso(sql`p.created_at`)} as created_at,
           ${iso(sql`p.edited_at`)} as edited_at, p.like_count, p.comment_count, u.username, u.name
      from page
      join posts as p on p.id = page.id
      join users as u on u.id = p.author_id
     order by p.created_at desc, p.id desc`;
}

function semiJoin(viewerId: string, cursor: Cursor | undefined, limit: number): SQL {
  const after = cursor
    ? sql`and (k.created_at, k.id) < (${cursor.createdAt}::timestamptz, ${cursor.id}::uuid)`
    : sql``;
  return withRows(sql`
    select k.id
      from posts as k
     where k.author_id in (select f.followee_id from follows as f where f.follower_id = ${viewerId})
           ${after}
     order by k.created_at desc, k.id desc
     limit ${limit}`);
}

function lateral(viewerId: string, cursor: Cursor | undefined, limit: number): SQL {
  const after = cursor
    ? sql`and (p.created_at, p.id) < (${cursor.createdAt}::timestamptz, ${cursor.id}::uuid)`
    : sql``;
  return withRows(sql`
    select k.id
      from follows as f
     cross join lateral (
             select p.id, p.created_at
               from posts as p
              where p.author_id = f.followee_id ${after}
              order by p.created_at desc, p.id desc
              limit ${limit}
           ) as k
     where f.follower_id = ${viewerId}
     order by k.created_at desc, k.id desc
     limit ${limit}`);
}

const VARIANTS: Record<Variant, typeof semiJoin> = { A: semiJoin, B: lateral };
const queryOf = (variant: Variant, viewer: Viewer) =>
  VARIANTS[variant](viewer.id, viewer.cursor, LIMIT);

// ---------------------------------------------------------------------------------------------
// Setup and cleanup
// ---------------------------------------------------------------------------------------------

// Refuses NODE_ENV=production and any database that isn't on this machine (the seeds' guard).
const target = assertLocalDevelopmentDatabase();
// One connection, so that SET LOCAL and the warm cache belong to the queries being measured. No
// statement timeout: a slow variant is a result here, not a failure.
const { pool, db } = createDatabase({ maxConnections: 1, statementTimeoutMs: 0 });

async function rowsOf<T extends Record<string, unknown>>(query: SQL) {
  return (await db.execute<T>(query)).rows;
}

async function one<T extends Record<string, unknown>>(query: SQL) {
  const [row] = await rowsOf<T>(query);
  if (!row) throw new Error('Expected a row: is the large dataset loaded (pnpm db:seed:large)?');
  return row;
}

/** Deletes the script's users; their posts and follows go with them (ON DELETE CASCADE). */
async function removeBenchUsers(): Promise<number> {
  const result = await db.execute(sql`delete from users where username like ${`${PREFIX}%`}`);
  return result.rowCount ?? 0;
}

/** `count` users named bench-feed-<kind>-1, -2, … */
async function createUsers(kind: string, count: number): Promise<void> {
  await db.execute(sql`
    insert into users (email, username, name, password_hash)
    select ${`${PREFIX}${kind}-`}::text || n || '@example.com', ${`${PREFIX}${kind}-`}::text || n,
           'Bench ' || n, 'not-a-real-hash'
      from generate_series(1, ${count}::int) as n`);
}

const idOf = async (username: string) =>
  (await one<{ id: string }>(sql`select id from users where username = ${username}`)).id;

/** The special viewer `kind` follows everyone the query returns. */
async function createViewer(kind: string, followees?: SQL): Promise<string> {
  await createUsers(kind, 1);
  const id = await idOf(`${PREFIX}${kind}-1`);
  if (followees) {
    await db.execute(sql`
      insert into follows (follower_id, followee_id)
      select ${id}::uuid, x.id from (${followees}) as x`);
  }
  return id;
}

async function createViewers(): Promise<Viewer[]> {
  // The median number of followees and, among those users, the median feed size.
  const typical = await one<{ id: string; username: string; followees: number; feed: number }>(sql`
    with sized as (
      select u.id, u.username, u.following_count as followees,
             (select coalesce(sum(a.post_count), 0)::int
                from follows as f join users as a on a.id = f.followee_id
               where f.follower_id = u.id) as feed
        from users as u
       where u.username like 'load-user-%'
         and u.following_count = (select percentile_disc(0.5) within group (order by following_count)
                                    from users where username like 'load-user-%')
    )
    select * from sized
     where feed = (select percentile_disc(0.5) within group (order by feed) from sized)
     order by username limit 1`);
  if (typical.feed < DEEP + LIMIT) {
    throw new Error(`The typical feed has ${typical.feed} posts: too few for the deep page.`);
  }

  // 50 authors with 2 posts each, spread over the seed's year.
  await createUsers('quiet-author', 50);
  await db.execute(sql`
    insert into posts (author_id, content, created_at)
    select u.id, 'Bench post', now() - (row_number() over (order by k, u.id) - 0.5) * interval '3.65 days'
      from users as u cross join generate_series(1, 2) as k
     where u.username like ${`${PREFIX}quiet-author-%`}`);
  // 2,000 authors with one post each, older than every seeded post.
  await createUsers('gone-author', 2000);
  await db.execute(sql`
    insert into posts (author_id, content, created_at)
    select id, 'Bench post', now() - interval '13 months' - row_number() over (order by id) * interval '1 second'
      from users where username like ${`${PREFIX}gone-author-%`}`);

  const authors = (kind: string) =>
    sql`select id from users where username like ${`${PREFIX}${kind}-author-%`}`;
  const viewers: Viewer[] = [
    { name: 'Typical', id: typical.id },
    { name: 'Quiet', id: await createViewer('quiet', authors('quiet')) },
    {
      name: 'Many',
      // 2,000 seeded authors spread evenly over the ids, so popular and quiet ones alike.
      id: await createViewer(
        'many',
        sql`select id from (
              select id, row_number() over (order by id) as n, count(*) over () as total
                from users where username like 'load-user-%' and post_count > 0) as a
             where n * 2000 / total > (n - 1) * 2000 / total`,
      ),
    },
    { name: 'Nobody', id: await createViewer('nobody') },
    {
      name: 'Typical, deep',
      id: typical.id,
      cursor: await one<Cursor>(sql`
        select ${iso(sql`p.created_at`)} as "createdAt", p.id
          from posts as p join follows as f on f.followee_id = p.author_id
         where f.follower_id = ${typical.id}
         order by p.created_at desc, p.id desc
         offset ${DEEP - 1} limit 1`),
    },
    {
      name: 'Short feed',
      id: await createViewer('short', sql`${authors('quiet')} order by username limit 3`),
    },
    { name: 'Gone quiet', id: await createViewer('gone', authors('gone')) },
  ];

  console.log(
    `Typical viewer: ${typical.username}, ${typical.followees} followees, ${typical.feed} feed posts`,
  );
  const sizes = await rowsOf(sql`
    select v.username, v.following_count as followees,
           (select coalesce(sum(a.post_count), 0)::int
              from follows as f join users as a on a.id = f.followee_id
             where f.follower_id = v.id) as feed_posts
      from users as v
     where v.username in (${sql.join(
       ['quiet', 'many', 'nobody', 'short', 'gone'].map((kind) => sql`${`${PREFIX}${kind}-1`}`),
       sql`, `,
     )})`);
  console.table(sizes);
  return viewers;
}

// ---------------------------------------------------------------------------------------------
// Measuring
// ---------------------------------------------------------------------------------------------

type PlanNode = {
  'Node Type': string;
  'Index Name'?: string;
  'Relation Name'?: string;
  'Actual Rows': number;
  'Actual Loops': number;
  'Shared Hit Blocks': number;
  'Shared Read Blocks': number;
  'Rows Removed by Filter'?: number;
  'Rows Removed by Join Filter'?: number;
  Plans?: PlanNode[];
};
type Explained = {
  Plan: PlanNode;
  'Execution Time': number;
  'Planning Time': number;
  JIT?: object;
};
type Executor = Pick<typeof db, 'execute'>;

async function explain(query: SQL, executor: Executor = db): Promise<Explained> {
  const { rows } = await executor.execute<{ 'QUERY PLAN': [Explained] }>(
    sql`explain (analyze, buffers, format json) ${query}`,
  );
  const [row] = rows;
  if (!row) throw new Error('EXPLAIN returned nothing');
  return row['QUERY PLAN'][0];
}

/** The plan as an indented outline: what each node reads, rows per loop × loops. */
function outline(node: PlanNode, depth = 0): string {
  const on = node['Index Name'] ?? node['Relation Name'];
  const removed = node['Rows Removed by Filter'] ?? 0;
  const line =
    `${'  '.repeat(depth + 2)}${node['Node Type']}${on ? ` ${on}` : ''}` +
    ` (rows ${node['Actual Rows']} x ${node['Actual Loops']}` +
    `${removed ? `, removed ${removed}` : ''}` +
    `, buffers ${node['Shared Hit Blocks'] + node['Shared Read Blocks']})`;
  return [line, ...(node.Plans ?? []).map((child) => outline(child, depth + 1))].join('\n');
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0; // RUNS is odd
}

const ms = (value: number) => value.toFixed(2);
const pages = ({ Plan }: Explained) => `${Plan['Shared Hit Blocks']}+${Plan['Shared Read Blocks']}`;

async function repeat<T>(work: () => Promise<T>): Promise<T[]> {
  const results: T[] = [];
  for (let run = 0; run < RUNS; run += 1) results.push(await work());
  return results;
}

/** Wall-clock milliseconds of the plain query, as the API would send it. */
async function clientTime(query: SQL, executor: Executor = db): Promise<number> {
  const started = performance.now();
  await executor.execute(query);
  return performance.now() - started;
}

/** The medians of one variant for one viewer. Buffers are hit+read, from the last EXPLAIN. */
async function measure(query: SQL, executor: Executor = db) {
  const client = await repeat(() => clientTime(query, executor));
  const explained = await repeat(() => explain(query, executor));
  const last = explained.at(-1);
  if (!last) throw new Error('No EXPLAIN runs');
  return {
    row: {
      'client ms (median)': ms(median(client)),
      'EXPLAIN ms (median)': ms(median(explained.map((e) => e['Execution Time']))),
      'planning ms (median)': ms(median(explained.map((e) => e['Planning Time']))),
      'buffers hit+read': pages(last),
      jit: last.JIT ? 'yes' : '',
    },
    plan: outline(last.Plan),
  };
}

const startedAt = performance.now();
try {
  const leftovers = await removeBenchUsers();
  if (leftovers > 0) console.log(`Deleted ${leftovers} users left behind by an earlier run`);

  const viewers = await createViewers();
  // Fresh statistics, and pages marked all-visible (which index-only scans need): the same state
  // for both variants, and the best case for index-only scans.
  await db.execute(sql`vacuum (analyze) users, posts, follows`);

  const { posts, size } = await one<{ posts: string; size: string }>(sql`
    select count(*)::text as posts, pg_size_pretty(pg_table_size('posts')) as size from posts`);
  console.log(`Database ${target}: ${posts} posts, posts table ${size} without indexes`);

  // First runs, before anything warms the cache for these viewers. A goes first, so B may find
  // pages A has just read.
  const first = new Map<string, Explained>();
  for (const viewer of viewers) {
    for (const variant of ['A', 'B'] as const) {
      first.set(viewer.name + variant, await explain(queryOf(variant, viewer)));
    }
  }

  // Both variants must return the same rows, or their times mean nothing.
  for (const viewer of viewers) {
    const a = await rowsOf(queryOf('A', viewer));
    const b = await rowsOf(queryOf('B', viewer));
    if (JSON.stringify(a) !== JSON.stringify(b)) {
      throw new Error(`The variants return different rows for the viewer "${viewer.name}"`);
    }
  }
  console.log('Both variants return the same rows for every viewer.');

  const table: Record<string, string>[] = [];
  const plans: string[] = [];
  for (const viewer of viewers) {
    for (const variant of ['A', 'B'] as const) {
      const { row, plan } = await measure(queryOf(variant, viewer));
      const start = first.get(viewer.name + variant);
      table.push({
        viewer: viewer.name,
        variant,
        'first EXPLAIN ms': start ? ms(start['Execution Time']) : '',
        'first buffers': start ? pages(start) : '',
        ...row,
      });
      plans.push(`${viewer.name}, ${variant}:\n${plan}`);
    }
  }
  console.table(table);

  // Closer to real life after many likes: a like updates the post's row, and its page loses the
  // all-visible mark until the next vacuum. Reported beside the table; it decides nothing.
  const withoutIndexOnly: Record<string, string>[] = [];
  await db.transaction(async (tx) => {
    await tx.execute(sql`set local enable_indexonlyscan = off`);
    for (const viewer of viewers.filter(({ name }) => name === 'Typical' || name === 'Many')) {
      for (const variant of ['A', 'B'] as const) {
        const { row } = await measure(queryOf(variant, viewer), tx);
        withoutIndexOnly.push({ viewer: viewer.name, variant, ...row });
      }
    }
  });
  console.log('Without index-only scans:');
  console.table(withoutIndexOnly);
  console.log(`Plans (last run of each):\n${plans.join('\n')}`);
} finally {
  await removeBenchUsers();
  const drift = await findCounterDrift(db);
  console.log(
    `Counter drift after the run: ${drift.length === 0 ? 'none' : JSON.stringify(drift)}`,
  );
  await pool.end();
  console.log(`Run time ${((performance.now() - startedAt) / 1000).toFixed(1)} s`);
}
