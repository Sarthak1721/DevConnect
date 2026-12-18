import { redis } from '../../lib/redis';
import { randomUrlSafeToken } from './pkce';

/**
 * One sync at a time per user (ADR 0018). Two overlapping syncs would make the same GitHub calls
 * twice and race to write the same snapshot.
 *
 *   SET gh:sync-lock:<userId> <random token> NX PX 60000
 *
 * NX: only if nobody holds it. PX: it expires by itself after 60 s, so a crashed process can't
 * hold it forever; a sync makes at most three GitHub calls of at most 5 s each, plus one short
 * transaction, well inside that.
 *
 * Releasing compares the token before deleting (a small Lua script, run atomically by Redis): if
 * a slow sync outlived its 60 s and another one took the lock since, the slow one must not delete
 * the newer holder's lock. Redis 8.4 has DELEX … IFEQ for this, but Upstash may not; EVAL works
 * everywhere.
 */

const LOCK_TTL_MS = 60_000;

const RELEASE_IF_OWNER = `
if redis.call('get', KEYS[1]) == ARGV[1] then
  return redis.call('del', KEYS[1])
end
return 0`;

function keyOf(userId: string): string {
  return `gh:sync-lock:${userId}`;
}

/** The lock's token if this call got the lock, null if another sync holds it. Throws if Redis is down. */
export async function acquireSyncLock(userId: string): Promise<string | null> {
  const token = randomUrlSafeToken();
  const reply = await redis.set(keyOf(userId), token, {
    expiration: { type: 'PX', value: LOCK_TTL_MS },
    condition: 'NX',
  });
  return reply === 'OK' ? token : null;
}

/** Releases the lock if this token still holds it. Never throws: the expiry is the fallback. */
export async function releaseSyncLock(userId: string, token: string): Promise<void> {
  try {
    await redis.eval(RELEASE_IF_OWNER, { keys: [keyOf(userId)], arguments: [token] });
  } catch {
    // Redis went away mid-sync: the lock expires within a minute anyway.
  }
}
