// pnpm bench:search   (needs `pnpm infra:up` and `pnpm db:seed:large --realistic`)
//
// Times the search queries on the local database, imported from the search module, so this measures
// exactly what the API runs (docs/adr/0028 and 0029). For the newest posts it also times the plain
// query without MATERIALIZED, which lives only here, to show what that word is for.
//
// The rule, fixed before measuring: at 100,000 posts and 10,000 people, the client-timed median of 5
// stays under 150 ms for every kind of search. Twelve common words joined with "or" are reported
// only: nobody types them by accident, and the rate limit covers those who do it on purpose.
//
// Reads only: it creates and deletes nothing.
import { sql, type SQL } from 'drizzle-orm';
import { db, pool } from '../src/db/client';
import { assertLocalDevelopmentDatabase } from '../src/db/seed/guard';
import { AUTHOR_COLUMNS } from '../src/db/sql-helpers';
import { POST_COLUMNS } from '../src/modules/posts/posts.repository';
import { findSkillKeys, searchPeopleQuery } from '../src/modules/search/people.repository';
import {
  possibleSkillKeys,
  readPeopleText,
  toPeopleTerms,
} from '../src/modules/search/people-words';
import { searchPostsQuery } from '../src/modules/search/search.repository';

const RUNS = 5;
const LIMIT = 21; // a page of 20 plus the row that says whether another page exists
const MAX_MS = 150;
const RULE_POSTS = 100_000;
const RULE_PEOPLE = 10_000;

/** Kind → what is typed. */
const POST_SEARCHES = {
  'one common word': 'post',
  'three common words, or': 'post or user or api',
  'one word without another': 'post -api',
  'two words': 'refresh token',
  'a phrase': '"refresh token"',
  'a dotted word': 'node.js',
  'a rare word': 'argon2',
  'two rare words': 'zod cookie',
  'a word nobody uses': 'zyxwvut',
  'twelve common words, or':
    'post or user or api or test or run or key or page or row or sql or web or data or index',
};
const REPORTED_ONLY = 'twelve common words, or';

const PEOPLE_SEARCHES = {
  'a first name': 'priya',
  'first and last name': 'sarthak kankarej',
  'a typo that needs <<%': 'sharthak',
  'a typo that <% finds': 'venkatsh',
  'the most popular skill': 'javascript',
  'three popular skills': 'javascript python react',
  'a skill without its dot': 'nodejs',
  'a name and a skill': 'priya react',
  nobody: 'zyxwvut',
  'six single letters': 'q w x y z v',
};

/** Newest first as one would write it at first: Postgres may walk the posts by date. */
function plainNewest(q: string): SQL {
  const query = sql`websearch_to_tsquery('english', search_text(${q}))`;
  return sql`
    with page as (
      select id from posts
       where querytree(${query}) not in ('', 'T') and search_vector @@ ${query}
       order by created_at desc, id desc
       limit ${LIMIT}
    )
    select ${POST_COLUMNS}, ${AUTHOR_COLUMNS}
      from page join posts as p on p.id = page.id join users as u on u.id = p.author_id
     order by p.created_at desc, p.id desc`;
}

async function peopleQuery(q: string): Promise<SQL> {
  const text = readPeopleText(q);
  if (typeof text === 'string') throw new Error(`${q}: ${text}`);
  const terms = toPeopleTerms(text, await findSkillKeys(possibleSkillKeys(text)));
  if (typeof terms === 'string') throw new Error(`${q}: ${terms}`);
  return searchPeopleQuery(text.text, terms, undefined, LIMIT);
}

type Timed = { median: number; rows: number };

/** One warm-up, then the median of RUNS, on the client's clock. */
async function time(work: () => Promise<{ rows: unknown[] }>): Promise<Timed> {
  const { rows } = await work();
  const times: number[] = [];
  for (let run = 0; run < RUNS; run += 1) {
    const started = performance.now();
    await work();
    times.push(performance.now() - started);
  }
  times.sort((a, b) => a - b);
  return { median: times[(RUNS - 1) / 2] ?? 0, rows: rows.length };
}

const ms = (value: number) => value.toFixed(1);

async function explain(title: string, query: SQL): Promise<string> {
  const { rows } = await db.execute<{ 'QUERY PLAN': string }>(
    sql`explain (analyze, buffers, costs off, timing off, summary on) ${query}`,
  );
  const plan = rows.map((row) => row['QUERY PLAN']).join('\n');
  console.log(`\n${title}\n${plan}`);
  return plan;
}

const target = assertLocalDevelopmentDatabase();
const failures: string[] = [];
try {
  // This session only; the API keeps its limit. A slow query is a result here, not a failure.
  await db.execute(sql`set statement_timeout = 0`);
  const { rows } = await db.execute<Record<string, number>>(sql`
    select (select count(*) from posts)::int as posts, (select count(*) from users)::int as people,
           (select count(*) from skills)::int as skills,
           (select count(*) from users where username like 'load-user-%')::int as plain`);
  const size = rows[0];
  if (!size?.posts || size.plain) {
    throw new Error('Load the realistic data first: pnpm db:seed:large --realistic');
  }
  const ruled = size.posts === RULE_POSTS && size.people === RULE_PEOPLE;
  console.log(
    `Database ${target}: ${size.posts} posts, ${size.people} people, ${size.skills} skills. ` +
      `Median of ${RUNS} after a warm-up.` +
      (ruled ? ` Rule: under ${MAX_MS} ms.` : ' No rule at this size.'),
  );
  const judge = (kind: string, median: number) => {
    if (!ruled || kind === REPORTED_ONLY) return 'reported';
    if (median < MAX_MS) return 'pass';
    failures.push(`${kind}: ${ms(median)} ms`);
    return 'FAIL';
  };

  const postTable: Record<string, string | number>[] = [];
  for (const [kind, q] of Object.entries(POST_SEARCHES)) {
    const { rows: counted } = await db.execute<{ n: number }>(sql`
      select count(*)::int as n from posts
       where search_vector @@ websearch_to_tsquery('english', search_text(${q}))`);
    const best = await time(() => db.execute(searchPostsQuery(q, 'best', undefined, LIMIT)));
    const newest = await time(() => db.execute(searchPostsQuery(q, 'newest', undefined, LIMIT)));
    const plain = await time(() => db.execute(plainNewest(q)));
    postTable.push({
      kind,
      matches: counted[0]?.n ?? 0,
      'best ms': ms(best.median),
      'newest ms': ms(newest.median),
      'plain newest ms': ms(plain.median),
      rule: judge(kind, Math.max(best.median, newest.median)),
    });
  }
  console.log('\nPosts');
  console.table(postTable);

  const peopleTable: Record<string, string | number>[] = [];
  for (const [kind, q] of Object.entries(PEOPLE_SEARCHES)) {
    // Both statements of a request: which words are skills, then the search.
    const found = await time(async () => db.execute(await peopleQuery(q)));
    peopleTable.push({
      kind,
      typed: q,
      'rows (of 21)': found.rows,
      ms: ms(found.median),
      rule: judge(kind, found.median),
    });
  }
  console.log('People');
  console.table(peopleTable);

  await explain('A common word, best first', searchPostsQuery('post', 'best', undefined, LIMIT));
  await explain('A rare word, best first', searchPostsQuery('argon2', 'best', undefined, LIMIT));
  const name = PEOPLE_SEARCHES['first and last name'];
  const plan = await explain(`People: ${name}`, await peopleQuery(name));
  for (const index of ['users_name_trgm_idx', 'users_username_trgm_idx']) {
    if (!plan.includes(index)) failures.push(`${name}: the plan doesn't use ${index}`);
  }
  if (failures.length > 0) {
    console.error(`\nFAILED\n${failures.join('\n')}`);
    process.exitCode = 1;
  } else console.log(ruled ? '\nThe rule holds.' : '');
} finally {
  await pool.end();
}
