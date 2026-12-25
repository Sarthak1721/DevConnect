import type { AuthUser } from '@devconnect/shared';
import { and, eq, type SQL, sql } from 'drizzle-orm';
import { env } from '../../config/env';
import { db, type Executor, type Transaction } from '../../db/client';
import { profiles, users } from '../../db/schema';
import { avatarUrlOf } from '../../db/sql-helpers';
import type { TokenState } from './refresh-decision';

/**
 * Every SQL statement the auth module runs. The service decides WHAT should happen; this file
 * only knows HOW to say it to Postgres.
 *
 * Users go through Drizzle's query builder. The refresh-token statements are written as SQL
 * (still through Drizzle's `sql` tag, so every ${value} is sent as a bound parameter, never
 * pasted into the text): they're the heart of the session security, and reading them as SQL is
 * the easiest way to check them.
 */

// ---------------------------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------------------------

/** The columns a client may see about the signed-in user (never password_hash). */
const authUserColumns = {
  id: users.id,
  username: users.username,
  name: users.name,
  email: users.email,
  avatarUrl: sql<string | null>`${avatarUrlOf(sql`users`)}`,
};

export type NewUser = { name: string; username: string; email: string; passwordHash: string };

/** Registration creates the user and their (empty) profile together, inside the caller's transaction. */
export async function insertUserWithProfile(tx: Transaction, newUser: NewUser): Promise<AuthUser> {
  const [user] = await tx.insert(users).values(newUser).returning(authUserColumns);
  if (!user) throw new Error('INSERT ... RETURNING returned no row');
  await tx.insert(profiles).values({ userId: user.id });
  return user;
}

/** Only for checking a password. The hash never leaves the service. */
export type UserWithHash = AuthUser & { passwordHash: string };

async function findUserWithHash(where: SQL): Promise<UserWithHash | undefined> {
  const [user] = await db
    .select({ ...authUserColumns, passwordHash: users.passwordHash })
    .from(users)
    .where(where);
  return user;
}

export const findUserWithHashByEmail = (email: string) => findUserWithHash(eq(users.email, email));

export const findUserWithHashById = (id: string) => findUserWithHash(eq(users.id, id));

export async function findUserById(id: string): Promise<AuthUser | undefined> {
  const [user] = await db.select(authUserColumns).from(users).where(eq(users.id, id));
  return user;
}

/**
 * Replaces the hash that was just verified, and only that one. False when it's no longer the stored one:
 * without this condition, a sign-in that upgrades an old hash could write the old password back over a
 * change made in the meantime.
 */
export async function replacePasswordHash(
  executor: Executor,
  userId: string,
  verifiedHash: string,
  newHash: string,
): Promise<boolean> {
  const changed = await executor
    .update(users)
    .set({ passwordHash: newHash })
    .where(and(eq(users.id, userId), eq(users.passwordHash, verifiedHash)))
    .returning({ id: users.id });
  return changed.length > 0;
}

/** Any number will do, as long as nothing else in the API locks the same one. */
const ACCOUNT_DELETION_LOCK = 1_200_034;

/**
 * Lets account deletions run one after another, until the transaction ends. Two people who follow each
 * other and leave at the same moment would otherwise wait for each other's counters: a deadlock.
 */
export async function lockAccountDeletion(tx: Transaction): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(${ACCOUNT_DELETION_LOCK})`);
}

/**
 * Deletes the account, if `verifiedHash` is still the stored one. ON DELETE CASCADE takes everything
 * that belongs to it along, and the triggers correct other people's counters and hand over the pictures.
 */
export async function deleteUser(
  tx: Transaction,
  userId: string,
  verifiedHash: string,
): Promise<boolean> {
  const deleted = await tx
    .delete(users)
    .where(and(eq(users.id, userId), eq(users.passwordHash, verifiedHash)))
    .returning({ id: users.id });
  return deleted.length > 0;
}

// ---------------------------------------------------------------------------------------------
// Refresh tokens (docs/adr/0011)
//
// A login starts a FAMILY of tokens. Each refresh marks the presented token as rotated and adds
// its successor to the same family. Revocation is a property of the whole family: as soon as one
// of its tokens carries a revoked_at, no token in it works. Why not just check the token's own
// row? Because of a race: an UPDATE that revokes "every token in the family" can't see a successor
// that a concurrent refresh inserts at the same moment (it isn't committed yet), so that successor
// would escape the revocation. Checking the family at the moment a token is USED closes the gap.
// ---------------------------------------------------------------------------------------------

/** A login session lasts at most this long, however often it's refreshed. */
export const SESSION_MAX_DAYS = 30;

/** Two refreshes with the same token within this window are treated as a race, not a theft. */
export const REUSE_GRACE_SECONDS = 10;

/** True when any token in the family of `t` has been revoked (uses refresh_tokens_revoked_family_idx). */
const familyRevoked = sql`exists (
  select 1 from refresh_tokens as r
  where r.family_id = t.family_id and r.revoked_at is not null
)`;

export type IssuedRefreshToken = { id: string; familyId: string; expiresAt: Date };

// Raw SQL results arrive as the driver hands them over: Drizzle tells node-postgres to leave
// timestamps as text ("2026-11-24 06:08:58.038+00") and converts them only for columns it selected
// itself. So we convert here, exactly as Drizzle's timestamptz column does: new Date(text).
type IssuedRow = { id: string; family_id: string; expires_at: string };

const toIssued = (row: IssuedRow): IssuedRefreshToken => ({
  id: row.id,
  familyId: row.family_id,
  expiresAt: new Date(row.expires_at),
});

/**
 * Login, registration or a new password: the first token of a new family. All times come from the
 * database clock.
 *
 * Undefined when `verifiedHash` is no longer the stored one. The check and the insert are one statement,
 * and FOR SHARE waits for a password change that is under way: a sign-in with the old password can't
 * slip a session in just after the change has ended all of them.
 */
export async function startFamily(
  executor: Executor,
  token: { userId: string; verifiedHash: string; tokenHash: string; userAgent: string | null },
): Promise<IssuedRefreshToken | undefined> {
  const { rows } = await executor.execute<IssuedRow>(sql`
    with person as (
      select id from users
       where id = ${token.userId} and password_hash = ${token.verifiedHash}
         for share
    )
    insert into refresh_tokens
      (user_id, family_id, token_hash, expires_at, family_expires_at, user_agent)
    select person.id, uuidv7(), ${token.tokenHash},
           now() + make_interval(days => ${env.REFRESH_TOKEN_TTL_DAYS}),
           now() + make_interval(days => ${SESSION_MAX_DAYS}),
           ${token.userAgent}
      from person
    returning id, family_id, expires_at
  `);
  const [row] = rows;
  return row && toIssued(row);
}

/**
 * Atomically "uses up" a token: succeeds for exactly one caller, however many present the same
 * token at once. Concurrent callers wait for the first one's row lock; when it commits, Postgres
 * re-checks their WHERE clause, finds rotated_at set, and updates nothing for them.
 */
export async function claimToken(
  tx: Transaction,
  tokenHash: string,
): Promise<{ id: string; userId: string; familyId: string } | undefined> {
  const { rows } = await tx.execute<{ id: string; user_id: string; family_id: string }>(sql`
    update refresh_tokens as t
       set rotated_at = now()
     where t.token_hash = ${tokenHash}
       and t.rotated_at is null
       and t.retired_at is null
       and t.expires_at > now()
       and not ${familyRevoked}
    returning t.id, t.user_id, t.family_id
  `);
  const [row] = rows;
  return row && { id: row.id, userId: row.user_id, familyId: row.family_id };
}

/**
 * Adds a token to the family of an existing token: the successor after a rotation, or a sibling
 * during the grace period. Each refresh restarts the inactivity clock (REFRESH_TOKEN_TTL_DAYS),
 * but never past the family's own deadline. Inserts nothing if the family has expired or been
 * revoked in the meantime.
 *
 * created_at is never before the moment the existing token was rotated. now() is when a transaction
 * STARTED: one that started first but waited for the other's lock would otherwise add a token that
 * looks older than the rotation, and "was anything issued since used?" would miss it.
 */
export async function issueInFamilyOf(
  tx: Transaction,
  tokenId: string,
  token: { tokenHash: string; userAgent: string | null },
): Promise<IssuedRefreshToken | undefined> {
  const { rows } = await tx.execute<IssuedRow>(sql`
    insert into refresh_tokens
      (user_id, family_id, token_hash, created_at, expires_at, family_expires_at, user_agent)
    select t.user_id, t.family_id, ${token.tokenHash}, greatest(now(), t.rotated_at),
           least(now() + make_interval(days => ${env.REFRESH_TOKEN_TTL_DAYS}), t.family_expires_at),
           t.family_expires_at, ${token.userAgent}
      from refresh_tokens as t
     where t.id = ${tokenId}
       and t.family_expires_at > now()
       and not ${familyRevoked}
    returning id, family_id, expires_at
  `);
  const [row] = rows;
  return row && toIssued(row);
}

/** Records which token replaced which, so a session's chain can be audited later. */
export async function recordSuccessor(
  tx: Transaction,
  tokenId: string,
  successorId: string,
): Promise<void> {
  await tx.execute(
    sql`update refresh_tokens set replaced_by = ${successorId} where id = ${tokenId}`,
  );
}

/**
 * The first statement after a failed claim: locks the presented token and every token of its session
 * that nobody has used, always in the order of their ids. Everyone who may change those rows next goes
 * through here, so nobody waits for a row while holding one that the other needs (a deadlock), and
 * the state read afterwards can't change under us.
 *
 * It must be the first statement of its OWN transaction: a claim that waited for the token's row and
 * then found nothing to do still holds that one lock, taken out of order (docs/adr/0011).
 *
 * Sessions past their 30 days are left out. They are refused anyway, and the clean-up at sign-in may be
 * deleting them, in an order of its own.
 */
export async function lockPresentedAndUnused(tx: Transaction, tokenHash: string): Promise<void> {
  await tx.execute(sql`
    select t.id
      from refresh_tokens as t
     where t.family_id = (select p.family_id from refresh_tokens as p where p.token_hash = ${tokenHash})
       and (t.token_hash = ${tokenHash} or t.rotated_at is null)
       and t.family_expires_at > now()
     order by t.id
       for update
  `);
}

/** Everything decideRefresh() needs to know. Called after lockPresentedAndUnused(). */
export async function findTokenState(
  tx: Transaction,
  tokenHash: string,
): Promise<TokenState | undefined> {
  const { rows } = await tx.execute<{
    id: string;
    user_id: string;
    family_id: string;
    rotated: boolean;
    within_grace: boolean;
    retired: boolean;
    expired: boolean;
    successor_used: boolean;
    family_expired: boolean;
    family_revoked: boolean;
  }>(sql`
    select t.id, t.user_id, t.family_id,
           t.rotated_at is not null as rotated,
           coalesce(t.rotated_at > now() - make_interval(secs => ${REUSE_GRACE_SECONDS}), false)
             as within_grace,
           t.retired_at is not null as retired,
           t.expires_at <= now() as expired,
           exists (
             select 1 from refresh_tokens as s
              where s.family_id = t.family_id and s.id <> t.id
                and s.created_at >= t.rotated_at
                and s.retired_at is null and s.rotated_at is not null
           ) as successor_used,
           t.family_expires_at <= now() as family_expired,
           ${familyRevoked} as family_revoked
      from refresh_tokens as t
     where t.token_hash = ${tokenHash}
  `);
  const [row] = rows;
  return (
    row && {
      id: row.id,
      userId: row.user_id,
      familyId: row.family_id,
      rotated: row.rotated,
      withinGrace: row.within_grace,
      retired: row.retired,
      expired: row.expired,
      successorUsed: row.successor_used,
      familyExpired: row.family_expired,
      familyRevoked: row.family_revoked,
    }
  );
}

/**
 * A lost answer: the tokens issued since this one was rotated never reached the browser. They are
 * retired (if one turns up after all, it was stolen), and this token counts as rotated just now, so
 * that a second tab or a repeated request gets a sibling as usual.
 */
export async function retireUnusedSuccessors(tx: Transaction, tokenId: string): Promise<void> {
  await tx.execute(sql`
    update refresh_tokens as s
       set retired_at = now()
      from refresh_tokens as p
     where p.id = ${tokenId}
       and s.family_id = p.family_id and s.id <> p.id
       and s.created_at >= p.rotated_at
       and s.rotated_at is null and s.retired_at is null
  `);
  await tx.execute(sql`update refresh_tokens set rotated_at = now() where id = ${tokenId}`);
}

// Ending a session marks ONE row: a single revoked token already ends its whole family (above). It
// also means one row lock instead of thousands, so it can't get in the way of a refresh that is
// locking the same session's tokens.

/** Reuse: ends the session of this token. */
export async function endSessionOf(tx: Transaction, tokenId: string): Promise<void> {
  await tx.execute(
    sql`update refresh_tokens set revoked_at = now() where id = ${tokenId} and revoked_at is null`,
  );
}

/** Logout: ends the session that the presented token belongs to, whatever state the token is in. */
export async function endSessionOfToken(executor: Executor, tokenHash: string): Promise<void> {
  await executor.execute(sql`
    update refresh_tokens set revoked_at = now()
     where token_hash = ${tokenHash} and revoked_at is null
  `);
}

/**
 * "Log out everywhere": ends every session of the user, and returns how many there were. One row per
 * session, locked in the order of the sessions, so two of these at once can't block each other.
 */
export async function endAllSessions(executor: Executor, userId: string): Promise<number> {
  const result = await executor.execute(sql`
    with picked as (
      select distinct on (t.family_id) t.id
        from refresh_tokens as t
       where t.user_id = ${userId} and t.family_expires_at > now() and not ${familyRevoked}
       order by t.family_id, t.id
    ), locked as (
      select r.id
        from refresh_tokens as r
        join picked on picked.id = r.id
       order by r.family_id
         for update of r
    )
    update refresh_tokens as t set revoked_at = now() from locked where t.id = locked.id
  `);
  return result.rowCount ?? 0;
}

/**
 * Housekeeping at each login: deletes the user's sessions that are past their 30-day cap. All
 * tokens of a family share family_expires_at, so whole families go at once; a revoked family is
 * kept until then, because its revoked rows are what keep its other tokens unusable.
 */
export async function deleteExpiredFamilies(executor: Executor, userId: string): Promise<number> {
  const result = await executor.execute(sql`
    delete from refresh_tokens where user_id = ${userId} and family_expires_at <= now()
  `);
  return result.rowCount ?? 0;
}
