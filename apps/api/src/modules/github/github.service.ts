import type { GithubLinkOutcome } from '@devconnect/shared';
import { z } from 'zod';
import { env } from '../../config/env';
import { db } from '../../db/client';
import { AppError } from '../../lib/errors';
import { isPgError, PG_ERROR_CODES } from '../../lib/pg-errors';
import { lockUser } from '../users/users.repository';
import { githubClientFromEnv, GithubError } from './github.client';
import { mapUser } from './github.mapping';
import * as repo from './github.repository';
import { CALLBACK_PATH } from './link-cookie';
import { saveLinkState, takeLinkState } from './link-state';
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

/** The callback URL registered with the OAuth App: the web app's origin, through the /api proxy. */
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
  | 'user_gone';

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
// Unlink
// ---------------------------------------------------------------------------------------------

/** Removes the link and the snapshot. Nothing to revoke at GitHub: the grant went at link time. */
export async function unlink(userId: string): Promise<boolean> {
  return repo.deleteAccount(db, userId);
}
