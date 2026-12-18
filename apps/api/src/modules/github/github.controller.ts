import type { ApiSuccess, GithubLinkStart } from '@devconnect/shared';
import type { Request, Response } from 'express';
import { env } from '../../config/env';
import { enforceRateLimits, RATE_LIMITS } from '../../lib/rate-limit';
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
  await enforceRateLimits([{ rule: RATE_LIMITS.githubLinkPerUser, key: `user:${userId}` }]);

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
    result = await githubService.completeLink({ query: req.query, cookie: readLinkCookie(req) });
  } catch (error) {
    // An unexpected failure (the database, a bug): the browser still gets the editor back.
    req.log.error({ err: error, event: 'github.link_failed' }, 'GitHub link failed');
    result = { outcome: 'error', reason: 'unavailable' };
  }

  if (result.outcome === 'linked') {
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
