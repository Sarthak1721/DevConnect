import {
  type ApiSuccess,
  followListQuerySchema,
  type FollowResult,
  type FollowState,
  followStatesQuerySchema,
  type FollowUser,
  isPossibleUsername,
  type ListMeta,
} from '@devconnect/shared';
import type { Request, Response } from 'express';
import { AppError } from '../../lib/errors';
import { enforceRateLimits, RATE_LIMITS, userKey } from '../../lib/rate-limit';
import { authOf } from '../../middleware/authenticate';
import { profileNotFound, sessionEnded } from '../users/users.controller';
import * as followsService from './follows.service';

/** The HTTP side of follows. Events are logged with ids only. */

/** The username from the path, lower-cased; one that can't exist gets a 404 without a query. */
function usernameOf(req: Request): string {
  const username = String(req.params.username).toLowerCase();
  if (!isPossibleUsername(username)) throw profileNotFound();
  return username;
}

/** PUT /api/v1/users/:username/follow (access token): 201 when this created the follow, else 200. */
export async function followUser(req: Request, res: Response): Promise<void> {
  await changeFollow(req, res, true);
}

/** DELETE /api/v1/users/:username/follow (access token): 200, also when there was no follow. */
export async function unfollowUser(req: Request, res: Response): Promise<void> {
  await changeFollow(req, res, false);
}

async function changeFollow(req: Request, res: Response, following: boolean): Promise<void> {
  // Validation first: a malformed username costs no attempt.
  const username = usernameOf(req);
  const { userId } = authOf(req);
  await enforceRateLimits([{ rule: RATE_LIMITS.followChangePerUser, key: userKey(userId) }]);

  const result = await followsService.setFollow(userId, username, following);
  switch (result.outcome) {
    case 'not_found':
      throw profileNotFound();
    case 'self':
      throw new AppError(400, 'VALIDATION_ERROR', "You can't follow yourself.");
    case 'session_ended':
      throw sessionEnded();
    case 'done': {
      const { followeeId, changed, followerCount } = result;
      req.log.info(
        { event: following ? 'user.followed' : 'user.unfollowed', userId, followeeId, changed },
        following ? 'User followed' : 'User unfollowed',
      );
      const body: ApiSuccess<FollowResult> = {
        success: true,
        data: { following: result.following, followerCount },
      };
      res.status(following && changed ? 201 : 200).json(body);
    }
  }
}

/** GET /api/v1/users/me/follow-states?usernames=… (access token) */
export async function getFollowStates(req: Request, res: Response): Promise<void> {
  const { usernames } = followStatesQuerySchema.parse(req.query);
  const { userId } = authOf(req);
  const body: ApiSuccess<FollowState[]> = {
    success: true,
    data: await followsService.getFollowStates(userId, usernames),
  };
  res.json(body);
}

/** GET /api/v1/users/:username/followers?cursor&limit (public) */
export async function listFollowers(req: Request, res: Response): Promise<void> {
  await sendList(req, res, 'followers');
}

/** GET /api/v1/users/:username/following?cursor&limit (public) */
export async function listFollowing(req: Request, res: Response): Promise<void> {
  await sendList(req, res, 'following');
}

async function sendList(
  req: Request,
  res: Response,
  kind: followsService.FollowListKind,
): Promise<void> {
  const { cursor, limit } = followListQuerySchema.parse(req.query);
  const page = await followsService.listFollows(kind, usernameOf(req), cursor, limit);
  if (!page) throw profileNotFound();
  const body: ApiSuccess<FollowUser[], ListMeta> = {
    success: true,
    data: page.users,
    meta: { nextCursor: page.nextCursor },
  };
  res.json(body);
}
