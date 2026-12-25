import type { Env } from '../config/env';

/**
 * What to tell the reader of the logs when the database or Redis can't be reached.
 *
 * Locally the cause is almost always the Docker containers, so the hint says how to start them.
 * In production that advice is wrong and sends you looking in the wrong place: there the usual
 * causes are a mistyped connection string or the provider being down. The variable is named,
 * never its value (it contains a password).
 *
 * Pure functions, so they can be unit-tested: server.ts and redis.ts, which log them, can't be
 * imported by a test without starting a server or opening a connection.
 */
type NodeEnv = Env['NODE_ENV'];

export function databaseUnreachableHint(nodeEnv: NodeEnv): string {
  return nodeEnv === 'production'
    ? "Database unreachable. Check DATABASE_URL and the provider's status page (Neon); see docs/deployment.md."
    : 'Database unreachable. Locally: is Docker running and did you run `pnpm infra:up`?';
}

export function redisUnreachableHint(nodeEnv: NodeEnv): string {
  return nodeEnv === 'production'
    ? "Redis unreachable: rate limits are counted in this process until it is back. Check REDIS_URL and the provider's status page (Upstash); see docs/deployment.md."
    : 'Redis unreachable: rate limits are counted in this process until it is back. Locally: `pnpm infra:up`.';
}
