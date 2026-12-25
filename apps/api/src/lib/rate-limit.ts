import { createHash } from 'node:crypto';
import type { Request } from 'express';
import { addressKey } from './address-key';
import { AppError } from './errors';
import { logger } from './logger';
import { type Bucket, FutureMoments, MemoryBuckets } from './memory-buckets';
import { redis } from './redis';

/**
 * Rate limiting with token buckets (docs/adr/0031).
 *
 * A rule allows L requests at once, and then one more every W / L. Unlike a counter per time window,
 * a bucket has no edge at which 2L get through, and it knows exactly when the next request will work.
 *
 * The rules that guard against guessing, sign-up floods and spam live in Redis: they must hold across
 * API instances and survive a restart. If Redis can't be reached, the same buckets are kept in this
 * process instead, so the limits stay on. Rules about sheer volume live in memory from the start.
 */

export type RateLimitRule = {
  /** Part of the bucket's key; also shows up in the answer. */
  name: string;
  /** L: requests allowed at once. */
  limit: number;
  /** W: how long an empty bucket takes to fill up, in seconds. */
  windowSeconds: number;
  /** Where the buckets live. */
  store: 'redis' | 'memory';
};

export const RATE_LIMITS = {
  /** Brute force against one account. ~970 guesses a day at most, hopeless against 15+ characters. */
  loginPerAccount: { name: 'login-account', limit: 10, windowSeconds: 15 * 60, store: 'redis' },
  /** One machine trying many accounts. Generous, because a campus or office shares one IP. */
  loginPerIp: { name: 'login-ip', limit: 50, windowSeconds: 15 * 60, store: 'redis' },
  /** Mass sign-ups; each also costs an Argon2 hash. 30: a class on one campus address can sign up. */
  registerPerIp: { name: 'register-ip', limit: 30, windowSeconds: 60 * 60, store: 'redis' },
  /** GitHub link attempts per user: each stores a state in Redis for 10 minutes. */
  githubLinkPerUser: { name: 'github-link', limit: 10, windowSeconds: 15 * 60, store: 'redis' },
  /** GitHub refreshes per user: each costs up to three calls from the app's 5,000 an hour. */
  githubSyncPerUser: { name: 'github-sync', limit: 10, windowSeconds: 60 * 60, store: 'redis' },
  /** New posts per user: plenty for a person, a brake on a script filling the explore page. */
  postCreatePerUser: { name: 'post-create', limit: 10, windowSeconds: 15 * 60, store: 'redis' },
  /** Post edits per user: fixing typos takes several saves in a row. */
  postEditPerUser: { name: 'post-edit', limit: 30, windowSeconds: 15 * 60, store: 'redis' },
  /** Likes and unlikes per user, together: a lot of reading and liking, but not a script. */
  likeChangePerUser: { name: 'like-change', limit: 100, windowSeconds: 15 * 60, store: 'redis' },
  /** Follows and unfollows per user, together: stops follow/unfollow churn by a script. */
  followChangePerUser: { name: 'follow-change', limit: 50, windowSeconds: 15 * 60, store: 'redis' },
  /** New comments and replies per user: a lively discussion, not a flood. */
  commentCreatePerUser: {
    name: 'comment-create',
    limit: 30,
    windowSeconds: 15 * 60,
    store: 'redis',
  },
  /** Uploaded images per user, photos and post images together: each costs CPU and storage. */
  imageUploadPerUser: { name: 'image-upload', limit: 20, windowSeconds: 60 * 60, store: 'redis' },
  /** Searches per IP, posts and people together. Generous: a campus or office shares one IP. */
  searchPerIp: { name: 'search-ip', limit: 100, windowSeconds: 5 * 60, store: 'redis' },
  /** Deleted posts and comments per user: tidying up, not a script emptying an account. */
  contentDeletePerUser: {
    name: 'content-delete',
    limit: 60,
    windowSeconds: 15 * 60,
    store: 'redis',
  },
  /** Every other write under /users/me: the profile, skills, featured repositories, removals. */
  profileSavePerUser: { name: 'profile-save', limit: 60, windowSeconds: 15 * 60, store: 'redis' },
  /** Typing the current password to change it or to delete the account: guessing, like a sign-in. */
  passwordConfirmPerUser: {
    name: 'password-confirm',
    limit: 10,
    windowSeconds: 15 * 60,
    store: 'redis',
  },

  // Volume, not guessing: these are cheap to count here, and may start again after a restart.

  /**
   * Every request, per address: 300 at once, then 20 a second. On Render's free plan (a tenth of a
   * CPU) the API answers about 85 simple requests a second, so one address gets at most a quarter.
   */
  perAddress: { name: 'address', limit: 300, windowSeconds: 15, store: 'memory' },

  /** Browsers coming back from GitHub, per address. */
  githubCallbackPerIp: {
    name: 'github-callback',
    limit: 60,
    windowSeconds: 15 * 60,
    store: 'memory',
  },
  /** GET /auth/me per user. Only the web app's Server Actions call it, once each. */
  identityPerUser: { name: 'identity', limit: 200, windowSeconds: 15 * 60, store: 'memory' },
} satisfies Record<string, RateLimitRule>;

export type RateLimitCheck = { rule: RateLimitRule; key: string };

/** The client's address as Express sees it (correct only if TRUST_PROXY_HOPS matches reality). */
export function ipKey(req: Request): string {
  return `ip:${addressKey(req.ip)}`;
}

/** The signed-in user, by id. */
export function userKey(userId: string): string {
  return `user:${userId}`;
}

/** Emails are personal data: Redis only ever sees their SHA-256. */
export function emailKey(email: string): string {
  return `email:${createHash('sha256').update(email).digest('hex')}`;
}

export type RateLimitRefusal = { retryAfterSeconds: number; rules: string[] };

type RuleBucket = Bucket & { group: string; rule: RateLimitRule };

/** Buckets of this process: the memory rules, and every rule while Redis can't be reached. */
const memory = new MemoryBuckets();
/** Until when a bucket in Redis refuses. Asking again before that would only cost commands. */
const refusedUntil = new FutureMoments();

function bucketOf({ rule, key }: RateLimitCheck): RuleBucket {
  return {
    key: `rl:${rule.name}:${key}`,
    group: `rl:${rule.name}`,
    capacity: rule.limit,
    intervalMs: (rule.windowSeconds * 1000) / rule.limit,
    rule,
  };
}

function refusalOf(buckets: RuleBucket[], waits: number[]): RateLimitRefusal | undefined {
  const longest = Math.max(0, ...waits);
  if (longest === 0) return undefined;
  return {
    retryAfterSeconds: Math.ceil(longest / 1000),
    rules: buckets.filter((_, i) => (waits[i] ?? 0) > 0).map((bucket) => bucket.rule.name),
  };
}

/** Takes one token for a rule that lives in memory. Undefined: allowed. */
export function takeInMemory(check: RateLimitCheck): RateLimitRefusal | undefined {
  const buckets = [bucketOf(check)];
  return refusalOf(buckets, memory.take(buckets, Date.now()));
}

/**
 * Takes one token from every bucket, or from none if one of them is empty: a refusal by one rule
 * costs the others nothing. Undefined: allowed.
 */
export async function takeFromBuckets(
  checks: RateLimitCheck[],
): Promise<RateLimitRefusal | undefined> {
  const buckets = checks.map(bucketOf);
  const now = Date.now();
  if (checks.every((check) => check.rule.store === 'memory')) {
    return refusalOf(buckets, memory.take(buckets, now));
  }

  // A script that keeps guessing after its refusal is answered from here, without Redis.
  const known = buckets.map((bucket) => Math.max(refusedUntil.get(bucket.key, now) - now, 0));
  const knownRefusal = refusalOf(buckets, known);
  if (knownRefusal) return knownRefusal;

  let waits: number[];
  try {
    waits = await redis.takeFromBuckets(buckets);
  } catch (error) {
    warnRedisDown(error);
    return refusalOf(buckets, memory.take(buckets, now));
  }
  buckets.forEach((bucket, i) => {
    const wait = waits[i] ?? 0;
    // Without room it's simply not remembered: a shared entry would refuse strangers.
    if (wait > 0 && refusedUntil.hasRoomFor(bucket.key)) refusedUntil.set(bucket.key, now + wait);
  });
  return refusalOf(buckets, waits);
}

/** The 429 answer for a refusal, wherever it's decided. */
export function rateLimited({ retryAfterSeconds, rules }: RateLimitRefusal): AppError {
  return new AppError(429, 'RATE_LIMITED', 'Too many attempts. Please wait and try again.', {
    details: { retryAfterSeconds, rules },
    headers: { 'Retry-After': String(retryAfterSeconds) },
  });
}

/** Counts one request against every check, or throws 429 RATE_LIMITED. */
export async function enforceRateLimits(checks: RateLimitCheck[]): Promise<void> {
  const refusal = await takeFromBuckets(checks);
  if (refusal) throw rateLimited(refusal);
}

// While Redis is down every request would log this; once a minute is enough.
let lastWarningAt = 0;

function warnRedisDown(error: unknown): void {
  const now = Date.now();
  if (now - lastWarningAt < 60_000) return;
  lastWarningAt = now;
  logger.warn({ err: error }, 'Rate limiter cannot reach Redis: counting in this process instead');
}

/** For tests: forgets everything this process remembers. */
export function resetRateLimits(): void {
  memory.clear();
  refusedUntil.clear();
  lastWarningAt = 0;
}
