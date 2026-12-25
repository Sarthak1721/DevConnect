import type { GithubLinkOutcome, GithubStatus } from '@devconnect/shared';
import { z } from 'zod';
import { env } from '../../config/env';
import { db } from '../../db/client';
import { AppError } from '../../lib/errors';
import { isPgError, PG_ERROR_CODES } from '../../lib/pg-errors';
import { lockUser } from '../users/users.repository';
import { type GithubClient, githubClientFromEnv, GithubError } from './github.client';
import {
  type MappedRepositories,
  mapRepositories,
  mapUser,
  type SnapshotRepository,
  usableEtag,
} from './github.mapping';
import * as repo from './github.repository';
import { CALLBACK_PATH } from './link-cookie';
import { saveLinkState, takeLinkState } from './link-state';
import { acquireSyncLock, releaseSyncLock } from './sync-lock';
import {
  codeChallengeS256,
  generateCodeVerifier,
  hashesMatch,
  randomUrlSafeToken,
  sha256Hex,
} from './pkce';

/**
 * The GitHub use cases, free of HTTP (docs/auth.md, ADR 0017). The controller turns HTTP into
 * these calls and their results into responses, redirects and log lines.
 */

/** Null when no OAuth App is configured: linking and refreshing then answer 503. */
const github = githubClientFromEnv();

export function isLinkingAvailable(): boolean {
  return github !== null;
}

function notConfigured(): AppError {
  return new AppError(503, 'SERVICE_UNAVAILABLE', "GitHub linking isn't configured.");
}

/** Throws 503 SERVICE_UNAVAILABLE when no OAuth App is configured. */
export function assertLinkingAvailable(): void {
  if (!github) throw notConfigured();
}

/**
 * Our redirect_uri: the web app's origin, through the /api proxy. It must be registered, exactly,
 * as one of the OAuth App's Redirect URIs (wildcard matching off).
 */
export function callbackUrl(): string {
  return `${env.WEB_ORIGIN}${CALLBACK_PATH}`;
}

// ---------------------------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------------------------

/**
 * Prepares a link attempt: a state for GitHub, a PKCE verifier kept here, and a binding-cookie
 * value for the browser. Returns the URL to send the browser to, and the cookie value.
 */
export async function startLink(
  userId: string,
): Promise<{ authorizeUrl: string; cookieValue: string }> {
  if (!github) throw notConfigured();

  const state = randomUrlSafeToken();
  const verifier = generateCodeVerifier();
  const cookieValue = randomUrlSafeToken();
  try {
    await saveLinkState(state, { userId, verifier, cookieHash: sha256Hex(cookieValue) });
  } catch (error) {
    // Fail closed: without the stored state the callback could never be checked.
    throw new AppError(
      503,
      'SERVICE_UNAVAILABLE',
      'GitHub linking is unavailable right now. Please try again later.',
      { cause: error },
    );
  }

  // No `scope` parameter: the token can read public information only, and nothing private on
  // GitHub is ever requested.
  const url = new URL(github.authorizeEndpoint);
  url.searchParams.set('client_id', github.clientId);
  url.searchParams.set('redirect_uri', callbackUrl());
  url.searchParams.set('state', state);
  url.searchParams.set('code_challenge', codeChallengeS256(verifier));
  url.searchParams.set('code_challenge_method', 'S256');
  return { authorizeUrl: url.href, cookieValue };
}

// ---------------------------------------------------------------------------------------------
// Callback
// ---------------------------------------------------------------------------------------------

export type LinkRejectReason =
  | 'unavailable'
  | 'denied'
  | 'unknown_state'
  | 'cookie_mismatch'
  | 'token_exchange_failed'
  | 'user_fetch_failed'
  | 'already_linked'
  | 'user_gone'
  | 'rate_limited';

export type LinkResult =
  | {
      outcome: 'linked';
      userId: string;
      githubUserId: number;
      replaced: boolean;
      /** False when deleting the grant at GitHub failed (best effort; logged). */
      grantDeleted: boolean;
    }
  | {
      outcome: Exclude<GithubLinkOutcome, 'linked'>;
      reason: LinkRejectReason;
      /** Known once the state was found. */
      userId?: string;
      grantDeleted?: boolean;
    };

// Express gives query values as strings, arrays or objects: anything but one short string is
// treated as missing.
const callbackQuerySchema = z.object({
  state: z.string().min(1).max(200).optional().catch(undefined),
  code: z.string().min(1).max(200).optional().catch(undefined),
  error: z.string().min(1).max(200).optional().catch(undefined),
});

/**
 * Checks and completes a link attempt, in this order:
 *   state missing, unknown, expired or used    → expired
 *   GitHub reports an error (the user denied)  → cancelled
 *   binding cookie missing or different        → expired
 *   code exchange or GET /user fails           → error
 *   GitHub account linked to another user      → taken
 *   otherwise                                  → linked
 * The state is consumed first, so it can never be used twice, whatever happens next.
 *
 * Never throws for an expected failure: the controller always redirects with an outcome.
 */
export async function completeLink(input: {
  query: unknown;
  cookie: string | undefined;
}): Promise<LinkResult> {
  if (!github) return { outcome: 'error', reason: 'unavailable' };

  const query = callbackQuerySchema.parse(input.query ?? {});
  if (query.state === undefined) return { outcome: 'expired', reason: 'unknown_state' };

  let stored;
  try {
    stored = await takeLinkState(query.state);
  } catch {
    return { outcome: 'error', reason: 'unavailable' };
  }

  if (query.error !== undefined) {
    return { outcome: 'cancelled', reason: 'denied', ...(stored && { userId: stored.userId }) };
  }
  if (stored === null) return { outcome: 'expired', reason: 'unknown_state' };

  const { userId } = stored;
  if (input.cookie === undefined || !hashesMatch(sha256Hex(input.cookie), stored.cookieHash)) {
    return { outcome: 'expired', reason: 'cookie_mismatch', userId };
  }
  if (query.code === undefined)
    return { outcome: 'error', reason: 'token_exchange_failed', userId };

  // The user's token: used for GET /user, then deleted at GitHub. It is never stored or logged,
  // and leaves this function's scope at its end.
  let accessToken: string;
  try {
    accessToken = await github.exchangeCode({
      code: query.code,
      codeVerifier: stored.verifier,
      redirectUri: callbackUrl(),
    });
  } catch (error) {
    if (error instanceof GithubError) {
      return { outcome: 'error', reason: 'token_exchange_failed', userId };
    }
    throw error;
  }

  // One call after another, never in parallel (GitHub's best practices).
  let githubUser;
  try {
    githubUser = mapUser(await github.getAuthenticatedUser(accessToken));
  } catch (error) {
    if (!(error instanceof GithubError)) throw error;
    githubUser = null;
  }
  const grantDeleted = await deleteGrantQuietly(accessToken);
  if (githubUser === null) {
    return { outcome: 'error', reason: 'user_fetch_failed', userId, grantDeleted };
  }

  try {
    const linked = await db.transaction(async (tx) => {
      // Locks the user's row, so a concurrent account deletion can't interleave; and says
      // whether the account still exists (it could be deleted within the 10 minutes).
      if (!(await lockUser(tx, userId))) return null;
      return repo.upsertLinkedAccount(tx, { userId, ...githubUser });
    });
    if (linked === null) return { outcome: 'error', reason: 'user_gone', userId, grantDeleted };
    return {
      outcome: 'linked',
      userId,
      githubUserId: githubUser.githubUserId,
      replaced: linked.replaced,
      grantDeleted,
    };
  } catch (error) {
    if (isPgError(error, PG_ERROR_CODES.UNIQUE_VIOLATION, 'github_accounts_github_user_id_key')) {
      return { outcome: 'taken', reason: 'already_linked', userId, grantDeleted };
    }
    throw error;
  }
}

/**
 * Deletes the app's grant at GitHub, so no usable token is left anywhere (it also removes
 * DevConnect from the user's authorized apps). Best effort: the link doesn't depend on it.
 */
async function deleteGrantQuietly(accessToken: string): Promise<boolean> {
  if (!github) return false;
  try {
    await github.deleteGrant(accessToken);
    return true;
  } catch (error) {
    if (error instanceof GithubError) return false;
    throw error;
  }
}

// ---------------------------------------------------------------------------------------------
// Sync (ADR 0018)
// ---------------------------------------------------------------------------------------------

export type SyncFailureReason = 'rate_limited' | 'upstream' | 'account_gone';

export type SyncOutcome =
  | { result: 'ok'; repos: number; deleted: number; rateLimitRemaining: number | null }
  | { result: 'not_modified'; rateLimitRemaining: number | null }
  | { result: 'error'; reason: SyncFailureReason; retryAfterSeconds?: number }
  /** Another sync of this user holds the lock. */
  | { result: 'busy' }
  | { result: 'not_linked' }
  /** No OAuth App configured, or Redis unreachable (the lock can't be taken). */
  | { result: 'unavailable' };

/** What the account shows after a failed sync: our words, never GitHub's. */
export const SYNC_ERROR_MESSAGES: Record<SyncFailureReason, string> = {
  rate_limited: "GitHub's rate limit was reached. Try again later.",
  upstream: "GitHub couldn't be reached. Try again later.",
  account_gone: 'This GitHub account no longer exists. Unlink it, or link another account.',
};

/**
 * Refreshes the user's snapshot from GitHub, at most one sync per user at a time (Redis lock).
 * Called after a successful link and by the editor's Refresh. Expected failures come back as an
 * outcome; the caller decides the HTTP answer.
 */
export async function syncAccount(userId: string): Promise<SyncOutcome> {
  if (!github) return { result: 'unavailable' };

  let lockToken: string | null;
  try {
    lockToken = await acquireSyncLock(userId);
  } catch {
    // Fail closed: without the lock, two syncs could overlap.
    return { result: 'unavailable' };
  }
  if (lockToken === null) return { result: 'busy' };

  try {
    const account = await repo.findAccountForSync(db, userId);
    if (!account) return { result: 'not_linked' };

    let fetched: FetchedSnapshot;
    try {
      fetched = await fetchSnapshot(github, account);
    } catch (error) {
      if (!(error instanceof GithubError)) throw error;
      const failure = error.failure;
      const reason: SyncFailureReason =
        failure.kind === 'rate_limited' ? 'rate_limited' : 'upstream';
      await repo.recordSyncFailure(db, userId, SYNC_ERROR_MESSAGES[reason]);
      return failure.kind === 'rate_limited'
        ? { result: 'error', reason, retryAfterSeconds: failure.retryAfterSeconds }
        : { result: 'error', reason };
    }

    if (fetched.kind === 'gone') {
      await repo.recordSyncFailure(db, userId, SYNC_ERROR_MESSAGES.account_gone);
      return { result: 'error', reason: 'account_gone' };
    }
    if (fetched.kind === 'not_modified') {
      await repo.recordNotModified(db, userId);
      return { result: 'not_modified', rateLimitRemaining: fetched.rateLimitRemaining };
    }

    const written = await db.transaction(async (tx) => {
      // Unlinked (or relinked) while GitHub was answering: write nothing.
      if (!(await repo.lockAccount(tx, userId))) return null;
      return repo.writeSnapshot(tx, userId, fetched);
    });
    if (written === null) return { result: 'not_linked' };
    return {
      result: 'ok',
      repos: fetched.repositories.length,
      deleted: written.deleted,
      rateLimitRemaining: fetched.rateLimitRemaining,
    };
  } finally {
    await releaseSyncLock(userId, lockToken);
  }
}

type FetchedSnapshot =
  | { kind: 'not_modified'; rateLimitRemaining: number | null }
  | { kind: 'gone' }
  | {
      kind: 'changed';
      login: string;
      etag: string | null;
      repositories: SnapshotRepository[];
      rateLimitRemaining: number | null;
    };

/**
 * Asks GitHub for the account's repositories, conditionally (If-None-Match), and makes sure they
 * really belong to the linked account. /users/{login}/repos works by login, and logins change:
 *
 *   404 for the stored login              → renamed (or deleted)
 *   a repository owned by another id      → renamed, and someone else took the old login
 *   an empty list                         → maybe that, by someone with no public repositories
 *
 * In those cases the account is looked up by its numeric id, which never changes: 404 means the
 * account is gone; a new login is stored and listed again (without the old ETag, which belonged
 * to the old URL). Calls are made one after another.
 */
async function fetchSnapshot(
  client: GithubClient,
  account: repo.AccountForSync,
): Promise<FetchedSnapshot> {
  const first = await listRepos(client, account.login, account.reposEtag);
  if (first.kind === 'not_modified') return first;

  let mapped: MappedRepositories | null = null;
  if (first.kind === 'listed') {
    mapped = mapRepositories(first.body, account.githubUserId);
    if (mapped === null) throw invalidResponse();
    // The usual case: the stored login still lists this account's own repositories.
    if (!mapped.foreignOwner && mapped.repositories.length > 0) {
      return changed(account.login, first, mapped.repositories);
    }
  }

  // Confirm who has the login now, by the account's permanent id.
  let current;
  try {
    current = mapUser(await client.getUserById(account.githubUserId));
  } catch (error) {
    if (error instanceof GithubError && error.failure.kind === 'not_found') return { kind: 'gone' };
    throw error;
  }
  if (current === null) throw invalidResponse();

  if (current.login !== account.login) {
    const renamed = await listRepos(client, current.login, null);
    if (renamed.kind !== 'listed') throw invalidResponse();
    const remapped = mapRepositories(renamed.body, account.githubUserId);
    if (remapped === null) throw invalidResponse();
    return changed(current.login, renamed, remapped.repositories);
  }

  // Same login: a 404 for an existing account is GitHub misbehaving, try again later; otherwise
  // the list (empty, or with stray entries already left out) is the truth.
  if (first.kind !== 'listed' || mapped === null) throw invalidResponse();
  return changed(account.login, first, mapped.repositories);
}

type Listing =
  | { kind: 'not_modified'; rateLimitRemaining: number | null }
  | { kind: 'missing' }
  | { kind: 'listed'; body: unknown; etag: string | null; rateLimitRemaining: number | null };

async function listRepos(
  client: GithubClient,
  login: string,
  etag: string | null,
): Promise<Listing> {
  try {
    const result = await client.listUserRepos(login, etag);
    return result.notModified
      ? { kind: 'not_modified', rateLimitRemaining: result.rateLimitRemaining }
      : { kind: 'listed', ...result };
  } catch (error) {
    if (error instanceof GithubError && error.failure.kind === 'not_found')
      return { kind: 'missing' };
    throw error;
  }
}

function changed(
  login: string,
  listing: Extract<Listing, { kind: 'listed' }>,
  repositories: SnapshotRepository[],
): FetchedSnapshot {
  return {
    kind: 'changed',
    login,
    etag: usableEtag(listing.etag),
    repositories,
    rateLimitRemaining: listing.rateLimitRemaining,
  };
}

function invalidResponse(): GithubError {
  return new GithubError('sync', { kind: 'upstream', status: null });
}

// ---------------------------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------------------------

/** The editor's view: whether linking works here, and the linked account with its snapshot. */
export async function getStatus(userId: string): Promise<GithubStatus> {
  return {
    linkingAvailable: isLinkingAvailable(),
    account: await repo.findStatusAccount(db, userId),
  };
}

// ---------------------------------------------------------------------------------------------
// Featured
// ---------------------------------------------------------------------------------------------

/**
 * Replaces the featured set (at most 6, validated by the shared schema). Every id must be one of
 * the caller's own snapshot rows; otherwise nothing changes (400). Null when no account is linked.
 */
export async function setFeatured(
  userId: string,
  repoIds: readonly number[],
): Promise<GithubStatus | null> {
  const linked = await db.transaction(async (tx) => {
    if (!(await repo.lockAccount(tx, userId))) return false;
    const featured = await repo.setFeatured(tx, userId, repoIds);
    if (featured !== repoIds.length) {
      // Thrown inside the transaction, so the UPDATE is rolled back.
      const message = "One or more repositories aren't in your GitHub list. Refresh and try again.";
      throw new AppError(400, 'VALIDATION_ERROR', 'The request contains invalid data.', {
        details: [{ path: 'repoIds', message }],
      });
    }
    return true;
  });
  return linked ? getStatus(userId) : null;
}

// ---------------------------------------------------------------------------------------------
// Unlink
// ---------------------------------------------------------------------------------------------

/** Removes the link and the snapshot. Nothing to revoke at GitHub: the grant went at link time. */
export async function unlink(userId: string): Promise<boolean> {
  return repo.deleteAccount(db, userId);
}
