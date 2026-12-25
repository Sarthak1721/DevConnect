// pnpm load-test   (needs `pnpm infra:up`, a large dataset: `pnpm db:seed:large`, and `pnpm build`)
//
// How many people can use the API at once? It starts the built API and lets people use it: everyone does one
// thing every 5 to 15 seconds, from an address of their own (load-test/people.ts). 100 people first, then
// 200, 300, … for a minute each, until more than 5 % of the requests take over 500 ms or one fails. The
// result is the last number before that; one more step shows what happens beyond it.
//
//   LOAD_TEST_LIMITS=docker pnpm load-test    in a container with the limits of Render's free plan: a tenth
//                                             of a CPU and 512 MB. Linux only; CI runs it like this.
//   pnpm load-test --seconds 10 --max 200     a quick look, for work on this script
//
// Postgres and Redis run beside it and have the whole machine, so this measures the API's process alone:
// neither Neon's nor Upstash's distance, nor their limits.
//
// Everything it stores belongs to sessions with a user agent of their own, and is deleted at the end. A
// killed run never gets there, so it first deletes what an earlier run left behind.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { VIA_HEADER } from '@devconnect/shared';
import { createClient } from '@redis/client';
import { sql } from 'drizzle-orm';
import { ApiProcess, freePort, pullImage, type Usage } from './load-test/api-process';
import { Api, live, MARK, type Measured, type Person } from './load-test/people';

// A key for this run only. The API's own modules read it as soon as they are loaded, so they come after it.
const jwtSecret = randomBytes(32).toString('base64url');
process.env.JWT_ACCESS_SECRET = jwtSecret;
const { env } = await import('../src/config/env');
const { createDatabase } = await import('../src/db/client');
const { findCounterDrift } = await import('../src/db/counter-drift');
const { assertLocalDevelopmentDatabase } = await import('../src/db/seed/guard');
const { generateRefreshToken, hashRefreshToken, signAccessToken } =
  await import('../src/modules/auth/tokens');

const { values: options } = parseArgs({
  options: {
    seconds: { type: 'string', default: '60' },
    max: { type: 'string', default: '1500' },
  },
});
const STEP_SECONDS = Number(options.seconds);
const MAX_PEOPLE = Number(options.max);
const STEP_PEOPLE = 100;
const WARM_UP_PEOPLE = Math.min(200, MAX_PEOPLE);
/** New people arrive spread over this time, before a step begins to count. */
const ARRIVAL_MS = 10_000;
const MAX_P95_MS = 500;
const REDIS_DATABASE = 3;

const inDocker = process.env.LOAD_TEST_LIMITS === 'docker';
if (inDocker && process.platform !== 'linux') {
  throw new Error(
    'LOAD_TEST_LIMITS=docker needs Linux: elsewhere, containers have another network.',
  );
}
if (!existsSync(fileURLToPath(new URL('../dist/app.js', import.meta.url)))) {
  throw new Error('The API has no build yet: run `pnpm build` first.');
}

// Refuses NODE_ENV=production and any database that isn't on this machine (the seeds' guard).
const target = assertLocalDevelopmentDatabase();
const redisUrl = new URL(env.REDIS_URL);
if (!['localhost', '127.0.0.1', '[::1]'].includes(redisUrl.hostname)) {
  throw new Error(`Refusing to use Redis on ${redisUrl.hostname}: only on this machine.`);
}
redisUrl.pathname = `/${REDIS_DATABASE}`;

const { pool, db } = createDatabase({ maxConnections: 1, statementTimeoutMs: 0 });

// ---------------------------------------------------------------------------------------------
// People, and what they leave behind
// ---------------------------------------------------------------------------------------------

/** Deletes the likes and comments of our sessions' people since those began, then the sessions. */
async function removeTraces(): Promise<number> {
  return db.transaction(async (tx) => {
    const since = sql`
      select user_id, min(created_at) as since from refresh_tokens
       where user_agent = ${MARK} group by user_id`;
    await tx.execute(sql`
      delete from post_likes as l using (${since}) as s
       where l.user_id = s.user_id and l.created_at >= s.since`);
    await tx.execute(sql`delete from comments where content = ${MARK}`);
    const sessions = await tx.execute(sql`delete from refresh_tokens where user_agent = ${MARK}`);
    return sessions.rowCount ?? 0;
  });
}

/** People who follow somebody, in an order that has nothing to do with how popular they are. */
async function choosePeople(): Promise<Person[]> {
  const { rows } = await db.execute<{ id: string }>(sql`
    select id from users where following_count > 0 order by md5(id::text) limit ${MAX_PEOPLE}`);
  if (rows.length < MAX_PEOPLE) {
    throw new Error(
      `Only ${rows.length} people follow somebody: run \`pnpm db:seed:large\` first.`,
    );
  }
  const people = rows.map(({ id }, i): Person => {
    const address = `10.0.${Math.floor(i / 250)}.${(i % 250) + 1}`;
    const refreshToken = generateRefreshToken();
    const nothing = { posts: [], nextCursor: null, unliked: [], likedHere: [] };
    return { id, address, accessToken: '', refreshToken, ...nothing };
  });
  // One session each, as a sign-in would have made it. Signing in itself isn't part of this: a password
  // hash is slow on purpose.
  const sessions = people.map((person) => ({
    user_id: person.id,
    token_hash: hashRefreshToken(person.refreshToken),
  }));
  await db.execute(sql`
    insert into refresh_tokens (user_id, family_id, token_hash, expires_at, family_expires_at, user_agent)
    select user_id, uuidv7(), token_hash, now() + interval '7 days', now() + interval '30 days', ${MARK}
      from jsonb_to_recordset(${JSON.stringify(sessions)}::jsonb) as s(user_id uuid, token_hash text)`);
  return people;
}

async function emptyRedis(): Promise<void> {
  const redis = createClient({ url: redisUrl.href, socket: { reconnectStrategy: false } });
  redis.on('error', () => {}); // reported by the rejected connect() below
  await redis.connect();
  await redis.flushDb();
  redis.destroy();
}

// ---------------------------------------------------------------------------------------------
// Measuring
// ---------------------------------------------------------------------------------------------

type Step = {
  people: number;
  requests: number;
  failed: number;
  p95: number;
  row: string;
};

/** The value that this share of all values doesn't exceed. */
function percentile(sorted: number[], share: number): number {
  return sorted[Math.max(0, Math.ceil(sorted.length * share) - 1)] ?? 0;
}

function summarize(people: number, results: Measured[], before: Usage, after: Usage): Step {
  const times = results.map((result) => result.ms).sort((a, b) => a - b);
  const failed = results.filter((result) => result.failure !== null).length;
  const p95 = percentile(times, 0.95);
  const ms = (value: number) => `${Math.round(value)} ms`;
  const cells = [
    people,
    (results.length / STEP_SECONDS).toFixed(1),
    ms(percentile(times, 0.5)),
    ms(p95),
    ms(percentile(times, 0.99)),
    ms(times.at(-1) ?? 0),
    failed,
    `${((after.cpuMs - before.cpuMs) / results.length).toFixed(1)} ms`,
    `${Math.round(after.memoryMiB)} MiB`,
  ];
  return { people, requests: results.length, failed, p95, row: `| ${cells.join(' | ')} |` };
}

const HEAD = [
  '| People | Requests/s | Median | p95 | p99 | Slowest | Failed | CPU per request | Memory |',
  '|-------:|-----------:|-------:|----:|----:|--------:|-------:|----------------:|-------:|',
];

/** On the screen, and in GitHub's summary of the job when there is one. */
function report(line: string): void {
  console.log(line);
  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (summary) appendFileSync(summary, `${line}\n`);
}

const fastEnough = (step: Step) => step.requests > 0 && step.failed === 0 && step.p95 <= MAX_P95_MS;

// ---------------------------------------------------------------------------------------------

const startedAt = performance.now();
let server: ApiProcess | undefined;
let api: Api | undefined;
try {
  const leftovers = await removeTraces();
  if (leftovers > 0) console.log(`Deleted ${leftovers} sessions left behind by an earlier run`);
  await emptyRedis();
  const people = await choosePeople();
  if (inDocker) await pullImage();

  const port = await freePort();
  const proxySecret = randomBytes(32).toString('base64url');
  // As in production: every request passes the proxy, and its line in the log costs CPU too.
  server = new ApiProcess(
    {
      NODE_ENV: 'test',
      LOG_LEVEL: 'info',
      PORT: String(port),
      WEB_ORIGIN: env.WEB_ORIGIN,
      TRUST_PROXY_HOPS: '1',
      PROXY_SECRETS: proxySecret,
      REQUIRE_PROXY_SECRET: 'true',
      DATABASE_URL: env.DATABASE_URL,
      REDIS_URL: redisUrl.href,
      JWT_ACCESS_SECRET: jwtSecret,
    },
    { inDocker },
  );
  const { failure } = server;
  const origin = `http://127.0.0.1:${port}`;
  const headers = { [VIA_HEADER]: `edge:${proxySecret}`, Origin: env.WEB_ORIGIN };
  await server.waitUntilReady(`${origin}/api/v1/health/ready`, headers);

  const results: Measured[] = [];
  const problems = new Set<string>();
  api = new Api(origin, headers, (result) => {
    results.push(result);
    if (result.failure === null) return;
    if (problems.size === 0) server?.printLastLines();
    if (!problems.has(result.failure)) console.error(`Failed: ${result.failure}`);
    problems.add(result.failure);
  });

  // A mistake in this script, as opposed to a failed request, ends the run.
  let reportMistake: (error: unknown) => void = () => {};
  const mistake = new Promise<never>((_resolve, reject) => (reportMistake = reject));
  mistake.catch(() => undefined);
  const wait = (ms: number) => Promise.race([sleep(ms), failure, mistake]);

  const present: AbortController[] = [];
  const lives: Promise<void>[] = [];
  const running = api;
  /** Lets people arrive or leave, until this many are there. */
  async function gather(count: number): Promise<void> {
    while (present.length > count) present.pop()?.abort();
    // Access tokens last 15 minutes, and a run takes longer.
    await Promise.all(
      people.slice(0, count).map(async (person) => {
        const session = { userId: person.id, sessionId: person.id };
        person.accessToken = await signAccessToken(session);
      }),
    );
    const arriving = people.slice(present.length, count);
    for (const [i, person] of arriving.entries()) {
      const leave = new AbortController();
      present.push(leave);
      const delay = (i / arriving.length) * ARRIVAL_MS;
      lives.push(live(running, person, delay, leave.signal).catch(reportMistake));
    }
    await wait(ARRIVAL_MS);
  }

  async function measure(count: number): Promise<Step> {
    if (!server) throw new Error('The API is not running');
    await gather(count);
    const before = await server.usage();
    const from = performance.now();
    await wait(STEP_SECONDS * 1000);
    const to = performance.now();
    const after = await server.usage();
    // Requests that began within the step but have no answer yet belong to it: they are the slowest.
    while (running.isWaitingFrom(to)) await wait(100);
    const counted = results.filter(({ startedAt: at }) => at >= from && at < to);
    results.length = 0;
    return summarize(count, counted, before, after);
  }

  const commit = execFileSync('git', ['rev-parse', '--short', 'HEAD']).toString().trim();
  const limits = inDocker ? 'docker (0.1 CPU, 512 MB)' : 'none';
  console.log(`Database ${target}. Warming up: ${WARM_UP_PEOPLE} people, not counted.`);
  await gather(WARM_UP_PEOPLE);
  await wait(STEP_SECONDS * 1000);
  results.length = 0;

  report(`### Load test: ${commit}, ${new Date().toISOString().slice(0, 10)}, limits: ${limits}\n`);
  for (const line of HEAD) report(line);
  let best = 0;
  let missed = false;
  for (let count = STEP_PEOPLE; count <= MAX_PEOPLE; count += STEP_PEOPLE) {
    const step = await measure(count);
    report(step.row);
    if (missed) break;
    if (fastEnough(step)) best = count;
    else missed = true;
  }
  const rule = `p95 at most ${MAX_P95_MS} ms, no failed request`;
  const more = missed ? '' : ', and no limit found: more people than that were not tried';
  report(`\nResult: ${best} people at once (${rule})${more}`);

  // Everybody finishes what they are doing. Their connections stay open, as a proxy's would.
  for (const leave of present) leave.abort();
  await Promise.race([Promise.all(lives), failure, mistake]);
  const connections = api.openConnections;
  const stopMs = await server.stop();
  if (stopMs !== null) {
    report(`Stopped after SIGTERM with ${connections} open connections: ${Math.round(stopMs)} ms`);
  }
} catch (error) {
  server?.printLastLines();
  throw error;
} finally {
  await server?.stop().catch((error: unknown) => console.error(error));
  api?.close();
  await removeTraces();
  const drift = await findCounterDrift(db);
  console.log(
    `Counter drift after the run: ${drift.length === 0 ? 'none' : JSON.stringify(drift)}`,
  );
  await pool.end();
  console.log(`Run time ${((performance.now() - startedAt) / 1000).toFixed(1)} s`);
}
