import {
  type ApiSuccess,
  githubFeaturedUpdateSchema,
  type GithubLinkStart,
  type GithubStatus,
} from '@devconnect/shared';
import type { Request, Response } from 'express';
import { env } from '../../config/env';
import { AppError } from '../../lib/errors';
import { enforceRateLimits, ipKey, RATE_LIMITS, takeInMemory, userKey } from '../../lib/rate-limit';
import { authOf } from '../../middleware/authenticate';
import * as githubService from './github.service';
import { clearLinkCookie, readLinkCookie, setLinkCookie } from './link-cookie';

/**
 * The HTTP side of GitHub linking. Security events are logged with ids and reason codes only:
 * never the authorization code, the state, the verifier, the cookie or a token.
 */

/** POST /api/v1/github/link (access token + trusted Origin, because it sets a cookie) */
export async function startLink(req: Request, res: Response): Promise<void> {
  const { userId } = authOf(req);
  // Before the rate limiter, so a missing setup doesn't use up the caller's attempts.
  githubService.assertLinkingAvailable();
  await enforceRateLimits([{ rule: RATE_LIMITS.githubLinkPerUser, key: userKey(userId) }]);

  const { authorizeUrl, cookieValue } = await githubService.startLink(userId);

  setLinkCookie(res, cookieValue);
  req.log.info({ event: 'github.link_started', userId }, 'GitHub link started');
  const body: ApiSuccess<GithubLinkStart> = { success: true, data: { authorizeUrl } };
  res.json(body);
}

/**
 * GET /api/v1/github/callback: the browser arrives here from GitHub (through the web app's /api
 * proxy). Whatever happens, the binding cookie is deleted and the browser is sent back to the
 * editor with one fixed code word: never details, never a URL taken from the request.
 */
export async function callback(req: Request, res: Response): Promise<void> {
  const started = performance.now();
  let result: githubService.LinkResult;
  try {
    const refusal = takeInMemory({ rule: RATE_LIMITS.githubCallbackPerIp, key: ipKey(req) });
    // A person's browser is waiting here: like every other failure, a refusal brings it back.
    result = refusal
      ? { outcome: 'error', reason: 'rate_limited' }
      : await githubService.completeLink({ query: req.query, cookie: readLinkCookie(req) });
  } catch (error) {
    // An unexpected failure (the database, a bug): the browser still gets the editor back.
    req.log.error({ err: error, event: 'github.link_failed' }, 'GitHub link failed');
    result = { outcome: 'error', reason: 'unavailable' };
  }

  if (result.outcome === 'linked') {
    // The first sync, so the profile shows repositories right away. Its failure doesn't undo
    // the link: the account then shows the error, and the owner can press Refresh.
    await syncAndLog(req, result.userId, 'link');
    req.log.info(
      {
        event: 'github.linked',
        userId: result.userId,
        githubUserId: result.githubUserId,
        replaced: result.replaced,
        durationMs: Math.round(performance.now() - started),
      },
      'GitHub account linked',
    );
  } else {
    req.log.warn(
      {
        event: 'github.link_rejected',
        reason: result.reason,
        ...(result.userId !== undefined && { userId: result.userId }),
      },
      'GitHub link rejected',
    );
  }
  if (result.grantDeleted === false) {
    req.log.warn(
      { event: 'github.grant_revoke_failed', ...('userId' in result && { userId: result.userId }) },
      "Couldn't delete the GitHub grant; the user can revoke it in GitHub's settings",
    );
  }

  clearLinkCookie(res);
  res.redirect(303, `${env.WEB_ORIGIN}/settings/profile?github=${result.outcome}`);
}

// ---------------------------------------------------------------------------------------------
// The editor's endpoints: /api/v1/users/me/github… (access token)
// ---------------------------------------------------------------------------------------------

function sendStatus(res: Response, status: GithubStatus): void {
  const body: ApiSuccess<GithubStatus> = { success: true, data: status };
  res.json(body);
}

function notLinked(): AppError {
  return new AppError(404, 'NOT_FOUND', 'No GitHub account is linked.');
}

/** GET /api/v1/users/me/github: link status and the whole snapshot (works without an OAuth App). */
export async function getStatus(req: Request, res: Response): Promise<void> {
  sendStatus(res, await githubService.getStatus(authOf(req).userId));
}

/** PUT /api/v1/users/me/github/featured: the complete set of featured repositories. */
export async function setFeatured(req: Request, res: Response): Promise<void> {
  const { repoIds } = githubFeaturedUpdateSchema.parse(req.body);
  const { userId } = authOf(req);
  await enforceRateLimits([{ rule: RATE_LIMITS.profileSavePerUser, key: userKey(userId) }]);

  const status = await githubService.setFeatured(userId, repoIds);
  if (!status) throw notLinked();

  req.log.info(
    { event: 'github.featured_updated', userId, count: repoIds.length },
    'Featured repositories updated',
  );
  sendStatus(res, status);
}

/** DELETE /api/v1/users/me/github: unlink. Idempotent: 204 whether or not one was linked. */
export async function unlink(req: Request, res: Response): Promise<void> {
  const { userId } = authOf(req);
  await enforceRateLimits([{ rule: RATE_LIMITS.profileSavePerUser, key: userKey(userId) }]);
  if (await githubService.unlink(userId)) {
    req.log.info({ event: 'github.unlinked', userId }, 'GitHub account unlinked');
  }
  res.status(204).end();
}

/** POST /api/v1/users/me/github/sync: refresh the snapshot now. */
export async function sync(req: Request, res: Response): Promise<void> {
  const { userId } = authOf(req);
  githubService.assertLinkingAvailable();
  await enforceRateLimits([{ rule: RATE_LIMITS.githubSyncPerUser, key: userKey(userId) }]);

  const outcome = await syncAndLog(req, userId, 'manual');
  switch (outcome.result) {
    case 'busy':
      throw new AppError(
        409,
        'SYNC_IN_PROGRESS',
        'A refresh is already running. Try again in a moment.',
      );
    case 'not_linked':
      throw notLinked();
    case 'unavailable':
      throw new AppError(
        503,
        'SERVICE_UNAVAILABLE',
        "GitHub can't be refreshed right now. Please try again later.",
      );
    case 'error':
      if (outcome.reason === 'rate_limited') {
        const retryAfter = String(outcome.retryAfterSeconds ?? 60);
        throw new AppError(
          503,
          'SERVICE_UNAVAILABLE',
          githubService.SYNC_ERROR_MESSAGES.rate_limited,
          {
            headers: { 'Retry-After': retryAfter },
          },
        );
      }
      if (outcome.reason === 'upstream') {
        throw new AppError(502, 'UPSTREAM_ERROR', githubService.SYNC_ERROR_MESSAGES.upstream);
      }
      // account_gone: a definite answer, not a failure to reach GitHub. The status says so.
      break;
    case 'ok':
    case 'not_modified':
      break;
  }
  sendStatus(res, await githubService.getStatus(userId));
}

/**
 * Runs a sync and writes its github.sync log line: the numbers for docs/deployment.md
 * (durationMs for a 200 vs a 304, GitHub's remaining rate limit) come from these lines.
 */
async function syncAndLog(
  req: Request,
  userId: string,
  trigger: 'link' | 'manual',
): Promise<githubService.SyncOutcome> {
  const started = performance.now();
  let outcome: githubService.SyncOutcome;
  try {
    outcome = await githubService.syncAccount(userId);
  } catch (error) {
    req.log.error(
      { err: error, event: 'github.sync', userId, trigger, result: 'failed' },
      'GitHub sync failed',
    );
    if (trigger === 'link') return { result: 'unavailable' };
    throw error;
  }
  const fields = {
    event: 'github.sync',
    userId,
    trigger,
    result: outcome.result,
    durationMs: Math.round(performance.now() - started),
    ...('reason' in outcome && { reason: outcome.reason }),
    ...('repos' in outcome && { repos: outcome.repos, deleted: outcome.deleted }),
    ...('rateLimitRemaining' in outcome && { rateLimitRemaining: outcome.rateLimitRemaining }),
  };
  if (outcome.result === 'ok' || outcome.result === 'not_modified') {
    req.log.info(fields, 'GitHub snapshot synced');
  } else {
    req.log.warn(fields, 'GitHub snapshot not synced');
  }
  return outcome;
}
