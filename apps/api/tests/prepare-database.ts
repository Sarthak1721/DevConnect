import { createClient } from '@redis/client';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Client, Pool } from 'pg';
import { runMigrations } from '../src/db/migrator.ts';
import { assertIsTestDatabase, assertIsTestRedis, redactUrl } from './test-database.ts';

/**
 * Prepares the database and Redis for a run of the integration tests (global-setup.ts) or of the browser
 * tests (apps/e2e/servers/start.ts). Node.js runs the second one directly, so everything imported here is
 * named with its file ending, and src/config/env stays out: it has its own connections.
 */

const HINT = 'Is it running? Locally: start Docker Desktop, then `pnpm infra:up`.';

/** Drops everything in the database and applies every migration from scratch. Refuses any but a test database. */
export async function prepareTestDatabase(
  databaseUrl: string,
  { create = false }: { create?: boolean } = {},
): Promise<void> {
  assertIsTestDatabase(databaseUrl);
  if (create) await createIfMissing(databaseUrl);

  const client = await connect(databaseUrl);
  try {
    await client.query('DROP SCHEMA IF EXISTS drizzle CASCADE');
    await client.query('DROP SCHEMA IF EXISTS public CASCADE');
    await client.query('CREATE SCHEMA public');
  } finally {
    await client.end();
  }

  const pool = new Pool({ connectionString: databaseUrl, max: 1 });
  try {
    await runMigrations(drizzle(pool));
  } finally {
    await pool.end();
  }
}

/** Checks that Redis answers, so a missing one fails here with a clear message, and can empty the database. */
export async function prepareTestRedis(
  redisUrl: string,
  { empty = false }: { empty?: boolean } = {},
): Promise<void> {
  assertIsTestRedis(redisUrl);
  // No reconnecting here: if Redis isn't there, fail at once instead of retrying forever.
  const redis = createClient({ url: redisUrl, socket: { reconnectStrategy: false } });
  redis.on('error', () => {}); // reported by the rejected connect() below
  try {
    await redis.connect();
  } catch (error) {
    throw new Error(`Cannot connect to Redis at ${redactUrl(redisUrl)}. ${HINT}`, { cause: error });
  }
  try {
    if (empty) await redis.flushDb();
  } finally {
    redis.destroy();
  }
}

async function createIfMissing(databaseUrl: string): Promise<void> {
  const { hostname, pathname } = new URL(databaseUrl);
  if (hostname !== '127.0.0.1' && hostname !== 'localhost') {
    throw new Error(`Refusing to create a database on ${hostname}: only on this machine.`);
  }
  const name = pathname.slice(1);
  // CREATE DATABASE takes no parameters, so the name goes into the SQL: letters, digits and _ only.
  if (!/^[a-z0-9_]+$/.test(name)) throw new Error(`Unexpected database name "${name}"`);

  const server = new URL(databaseUrl);
  server.pathname = '/postgres'; // exists on every server
  const client = await connect(server.href);
  try {
    const { rowCount } = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
    if (rowCount === 0) await client.query(`CREATE DATABASE ${name}`);
  } finally {
    await client.end();
  }
}

async function connect(url: string): Promise<Client> {
  const client = new Client({ connectionString: url });
  try {
    await client.connect();
  } catch (error) {
    throw new Error(`Cannot connect to the test database at ${redactUrl(url)}. ${HINT}`, {
      cause: error,
    });
  }
  return client;
}
