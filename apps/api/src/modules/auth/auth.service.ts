import {
  type AuthUser,
  type ChangePasswordRequest,
  findPasswordProblem,
  type LoginRequest,
  type RegisterRequest,
} from '@devconnect/shared';
import { env } from '../../config/env';
import { allOrNothing } from '../../db/all-or-nothing';
import { db, type Executor } from '../../db/client';
import { AppError } from '../../lib/errors';
import { isPgError, PG_ERROR_CODES } from '../../lib/pg-errors';
import { imageCleaner } from '../images/image-cleaner';
import { expireImagesOf } from '../images/images.repository';
import * as repo from './auth.repository';
import { isLeakedPassword, LEAKED_PASSWORD_MESSAGE } from './leaked-passwords';
import { hashPassword, needsUpgrade, verifyAgainstDummyHash, verifyPassword } from './password';
import { decideRefresh } from './refresh-decision';
import {
  generateRefreshToken,
  hashRefreshToken,
  isWellFormedRefreshToken,
  signAccessToken,
} from './tokens';

/**
 * The auth use cases, free of HTTP: no req, no res, no cookies. The controller translates
 * between HTTP and these functions, which keeps them easy to read and to test.
 */

/** Everything a successful register, login or refresh produces. */
export type IssuedSession = {
  user: AuthUser;
  accessToken: string;
  /** Seconds until the access token expires. */
  expiresIn: number;
  /** Raw refresh token: goes into the cookie, and nowhere else. */
  refreshToken: string;
  refreshTokenExpiresAt: Date;
};

/**
 * Starts a login session: a new refresh-token family plus an access token tied to it. Undefined when the
 * password was changed since `verifiedHash` was read.
 */
async function startSession(
  executor: Executor,
  user: AuthUser,
  verifiedHash: string,
  userAgent: string | null,
): Promise<IssuedSession | undefined> {
  const refreshToken = generateRefreshToken();
  await repo.deleteExpiredFamilies(executor, user.id);
  const issued = await repo.startFamily(executor, {
    userId: user.id,
    verifiedHash,
    tokenHash: hashRefreshToken(refreshToken),
    userAgent,
  });
  if (!issued) return undefined;
  return {
    user,
    accessToken: await signAccessToken({ userId: user.id, sessionId: issued.familyId }),
    expiresIn: env.JWT_ACCESS_TTL_SECONDS,
    refreshToken,
    refreshTokenExpiresAt: issued.expiresAt,
  };
}

// ---------------------------------------------------------------------------------------------
// Register
// ---------------------------------------------------------------------------------------------

export async function register(
  input: RegisterRequest,
  userAgent: string | null,
): Promise<IssuedSession> {
  await assertNotLeaked(input.password, 'password');
  // Hash before opening the transaction: no point holding a database connection for ~30 ms
  // of pure CPU work.
  const passwordHash = await hashPassword(input.password);

  try {
    // All or nothing: user, profile and first session are created together, or not at all.
    return await db.transaction(async (tx) => {
      const user = await repo.insertUserWithProfile(tx, {
        name: input.name,
        username: input.username,
        email: input.email,
        passwordHash,
      });
      const session = await startSession(tx, user, passwordHash, userAgent);
      if (!session) throw new Error('No session for the account just created');
      return session;
    });
  } catch (error) {
    // No "SELECT first, then INSERT" check: two people registering the same name at the same time
    // would both pass it. The UNIQUE index decides, atomically; we translate its verdict.
    if (isPgError(error, PG_ERROR_CODES.UNIQUE_VIOLATION, 'users_email_key')) {
      throw conflict('EMAIL_TAKEN', 'email', 'An account with this email already exists.');
    }
    if (isPgError(error, PG_ERROR_CODES.UNIQUE_VIOLATION, 'users_username_key')) {
      throw conflict('USERNAME_TAKEN', 'username', 'This username is already taken.');
    }
    throw error;
  }
}

/** Refuses a password that attackers already have on their lists. `field` is the form field it's for. */
async function assertNotLeaked(password: string, field: string): Promise<void> {
  if (await isLeakedPassword(password)) throw invalidField(field, LEAKED_PASSWORD_MESSAGE);
}

/** Like a failed Zod check, for a rule that a schema can't know. */
function invalidField(field: string, message: string): AppError {
  return new AppError(400, 'VALIDATION_ERROR', 'The request contains invalid data.', {
    details: [{ path: field, message }],
  });
}

function conflict(code: 'EMAIL_TAKEN' | 'USERNAME_TAKEN', field: string, message: string) {
  // Same details shape as a validation error, so the form can show it next to the field.
  return new AppError(409, code, message, { details: [{ path: field, message }] });
}

// ---------------------------------------------------------------------------------------------
// Login
// ---------------------------------------------------------------------------------------------

export type LoginResult =
  | { ok: true; session: IssuedSession }
  | { ok: false; reason: 'unknown_email' }
  | { ok: false; reason: 'wrong_password'; userId: string };

export async function login(input: LoginRequest, userAgent: string | null): Promise<LoginResult> {
  const upgraded = once(() => hashPassword(input.password));

  const result = await withVerifiedPassword(
    () => repo.findUserWithHashByEmail(input.email),
    input.password,
    async (user, verifiedHash) => {
      if (!needsUpgrade(verifiedHash)) return startSession(db, user, verifiedHash, userAgent);
      // The only moment we have the plain password: the hash uses old parameters, so upgrade it now.
      const newHash = await upgraded();
      const replaced = await repo.replacePasswordHash(db, user.id, verifiedHash, newHash);
      return replaced ? startSession(db, user, newHash, userAgent) : undefined;
    },
  );

  if (result.outcome === 'nobody') {
    // Same work, same time, same answer as a wrong password (see verifyAgainstDummyHash).
    await verifyAgainstDummyHash(input.password);
    return { ok: false, reason: 'unknown_email' };
  }
  if (result.outcome === 'wrong') {
    return { ok: false, reason: 'wrong_password', userId: result.userId };
  }
  return { ok: true, session: result.value };
}

// ---------------------------------------------------------------------------------------------
// Confirming a password (docs/adr/0034)
// ---------------------------------------------------------------------------------------------

type Confirmed<T> =
  { outcome: 'done'; value: T } | { outcome: 'wrong'; userId: string } | { outcome: 'nobody' };

/**
 * Checks a password, then acts on it. Shared by sign-in, password change and account deletion.
 *
 * Between the check and the act, another request may replace the stored hash, so every `act` names the
 * hash it relies on in its SQL, and answers undefined when that is no longer the stored one. Then we look
 * once more: after an upgrade of the hash (a sign-in elsewhere) the password is still right, after a
 * change of the password it isn't.
 */
async function withVerifiedPassword<T>(
  findPerson: () => Promise<repo.UserWithHash | undefined>,
  password: string,
  act: (person: AuthUser, verifiedHash: string) => Promise<T | undefined>,
): Promise<Confirmed<T>> {
  let userId = '';
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const found = await findPerson();
    if (!found) return { outcome: 'nobody' };
    const { passwordHash, ...person } = found;
    userId = person.id;
    if (!(await verifyPassword(passwordHash, password))) return { outcome: 'wrong', userId };
    const value = await act(person, passwordHash);
    if (value !== undefined) return { outcome: 'done', value };
  }
  return { outcome: 'wrong', userId };
}

/** The same promise every time: a second attempt doesn't hash the same password again. */
function once<T>(make: () => Promise<T>): () => Promise<T> {
  let made: Promise<T> | undefined;
  return () => (made ??= make());
}

/**
 * Changes the password, ends every session, and starts a new one for this browser. Input problems are
 * thrown (400), but only after the current password was right: nobody else gets to test passwords
 * against this person's details.
 */
export function changePassword(
  userId: string,
  { currentPassword, newPassword }: ChangePasswordRequest,
  userAgent: string | null,
): Promise<Confirmed<IssuedSession>> {
  const hashed = once(async () => {
    await assertNotLeaked(newPassword, 'newPassword');
    return hashPassword(newPassword);
  });

  return withVerifiedPassword(
    () => repo.findUserWithHashById(userId),
    currentPassword,
    async (person, verifiedHash) => {
      const problem = findPasswordProblem(newPassword, person);
      if (problem) throw invalidField('newPassword', problem);
      // Compared as they are hashed (password.ts), so no second hash is needed.
      if (newPassword.normalize('NFKC') === currentPassword.normalize('NFKC')) {
        throw invalidField('newPassword', "Choose a password you aren't using already.");
      }
      const newHash = await hashed();

      return allOrNothing(async (tx) => {
        const changed = await repo.replacePasswordHash(tx, person.id, verifiedHash, newHash);
        if (!changed) return undefined;
        await repo.endAllSessions(tx, person.id);
        return startSession(tx, person, newHash, userAgent);
      });
    },
  );
}

const DELETION_TRIES = 3;

/**
 * Deletes the account and everything that belongs to it, at once and for good. Meanwhile others go on
 * liking, commenting and following: these can still lock the same rows in another order than the deletion
 * does. Postgres then ends one of the two, and if it's ours, we run it again.
 */
export async function deleteAccount(userId: string, password: string): Promise<Confirmed<true>> {
  const result = await withVerifiedPassword(
    () => repo.findUserWithHashById(userId),
    password,
    async (_person, verifiedHash) => {
      for (let tryNumber = 1; ; tryNumber += 1) {
        try {
          return await allOrNothing(async (tx) => {
            await repo.lockAccountDeletion(tx);
            await expireImagesOf(tx, userId);
            return (await repo.deleteUser(tx, userId, verifiedHash)) || undefined;
          });
        } catch (error) {
          const deadlock = isPgError(error, PG_ERROR_CODES.DEADLOCK_DETECTED);
          if (!deadlock || tryNumber === DELETION_TRIES) throw error;
        }
      }
    },
  );
  // Their pictures are on the cleaner's list now, and due.
  if (result.outcome === 'done') imageCleaner.kick();
  return result;
}

// ---------------------------------------------------------------------------------------------
// Refresh: rotation with reuse detection (docs/adr/0011)
// ---------------------------------------------------------------------------------------------

export type RefreshResult =
  | {
      ok: true;
      session: IssuedSession;
      sessionId: string;
      via: 'rotation' | 'grace' | 'lost_answer';
    }
  | { ok: false; reason: 'malformed' | 'unknown' | 'expired' | 'revoked' }
  | { ok: false; reason: 'reused'; userId: string; sessionId: string };

/** What a transaction of refresh() decided; the access token is signed after it has committed. */
type RefreshOutcome =
  | {
      ok: true;
      issued: repo.IssuedRefreshToken;
      userId: string;
      via: 'rotation' | 'grace' | 'lost_answer';
    }
  | Extract<RefreshResult, { ok: false }>;

type NextToken = { tokenHash: string; userAgent: string | null };

/** The normal case: uses the token up and issues its successor. Undefined when it can't be claimed. */
function rotate(tokenHash: string, next: NextToken): Promise<RefreshOutcome | undefined> {
  return db.transaction(async (tx) => {
    const claimed = await repo.claimToken(tx, tokenHash);
    if (!claimed) return undefined;
    const successor = await repo.issueInFamilyOf(tx, claimed.id, next);
    // Only possible if the family was revoked between the two statements (a concurrent logout).
    if (!successor) return { ok: false, reason: 'revoked' };
    await repo.recordSuccessor(tx, claimed.id, successor.id);
    return { ok: true, issued: successor, userId: claimed.userId, via: 'rotation' };
  });
}

/** The token couldn't be claimed: finds out why, and acts on it (decideRefresh). */
function resolveUnclaimable(tokenHash: string, next: NextToken): Promise<RefreshOutcome> {
  return db.transaction(async (tx) => {
    await repo.lockPresentedAndUnused(tx, tokenHash);
    const state = await repo.findTokenState(tx, tokenHash);
    const decision = decideRefresh(state);
    if (decision.action === 'refuse') return { ok: false, reason: decision.reason };
    // decideRefresh refuses an unknown token, so there is a state from here on.
    if (!state) return { ok: false, reason: 'unknown' };

    if (decision.action === 'reuse') {
      await repo.endSessionOf(tx, state.id);
      return { ok: false, reason: 'reused', userId: state.userId, sessionId: state.familyId };
    }

    const lost = decision.action === 'lost_answer';
    if (lost) await repo.retireUnusedSuccessors(tx, state.id);
    const issued = await repo.issueInFamilyOf(tx, state.id, next);
    if (!issued) return { ok: false, reason: 'expired' };
    if (lost) await repo.recordSuccessor(tx, state.id, issued.id);
    return { ok: true, issued, userId: state.userId, via: lost ? 'lost_answer' : 'grace' };
  });
}

/**
 * Trades a refresh token for a new one (plus a new access token). What happens to a token that can't
 * simply be claimed is decided in refresh-decision.ts.
 *
 * Two transactions, not one: a claim that waited for another request and then found the token used
 * still holds that token's row lock until its transaction ends. Going on from there, two requests
 * with two tokens of one session could each hold what the other needs next: a deadlock.
 */
export async function refresh(
  presentedToken: string,
  userAgent: string | null,
): Promise<RefreshResult> {
  if (!isWellFormedRefreshToken(presentedToken)) return { ok: false, reason: 'malformed' };

  const tokenHash = hashRefreshToken(presentedToken);
  const nextToken = generateRefreshToken();
  const next = { tokenHash: hashRefreshToken(nextToken), userAgent };

  const outcome = (await rotate(tokenHash, next)) ?? (await resolveUnclaimable(tokenHash, next));
  if (!outcome.ok) return outcome;

  const user = await repo.findUserById(outcome.userId);
  // Deleting a user deletes their tokens (ON DELETE CASCADE), so this is a can't-happen guard.
  if (!user) return { ok: false, reason: 'unknown' };

  return {
    ok: true,
    via: outcome.via,
    sessionId: outcome.issued.familyId,
    session: {
      user,
      accessToken: await signAccessToken({ userId: user.id, sessionId: outcome.issued.familyId }),
      expiresIn: env.JWT_ACCESS_TTL_SECONDS,
      refreshToken: nextToken,
      refreshTokenExpiresAt: outcome.issued.expiresAt,
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Logout, current user
// ---------------------------------------------------------------------------------------------

/** Ends the session the token belongs to. Idempotent: an unknown or malformed token is a no-op. */
export async function logout(presentedToken: string): Promise<void> {
  if (!isWellFormedRefreshToken(presentedToken)) return;
  await repo.endSessionOfToken(db, hashRefreshToken(presentedToken));
}

/** Ends every session of the user, on every device. Returns how many sessions that ended. */
export async function logoutEverywhere(userId: string): Promise<number> {
  return repo.endAllSessions(db, userId);
}

export async function getCurrentUser(userId: string): Promise<AuthUser | undefined> {
  return repo.findUserById(userId);
}
