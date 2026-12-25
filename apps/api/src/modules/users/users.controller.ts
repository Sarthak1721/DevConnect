import {
  type ApiSuccess,
  isPossibleUsername,
  profileUpdateSchema,
  type PublicProfile,
  type SkillList,
  skillsUpdateSchema,
} from '@devconnect/shared';
import type { Request, Response } from 'express';
import { AppError } from '../../lib/errors';
import { enforceRateLimits, RATE_LIMITS, userKey } from '../../lib/rate-limit';
import { authOf } from '../../middleware/authenticate';
import * as usersService from './users.service';

/**
 * The HTTP side of profiles: read and validate the request, call the service, shape the response.
 * Express 5 forwards thrown errors and rejected promises to the error handler.
 *
 * Events are logged with ids and field names only: never the values people typed.
 */

export function profileNotFound(): AppError {
  return new AppError(404, 'NOT_FOUND', 'No developer with this username.');
}

/** A valid token for an account that no longer exists (deleted within the last 15 minutes). */
export function sessionEnded(): AppError {
  return new AppError(401, 'UNAUTHENTICATED', 'Your session has ended. Please sign in again.');
}

function sendProfile(res: Response, profile: PublicProfile): void {
  const body: ApiSuccess<PublicProfile> = { success: true, data: profile };
  res.json(body);
}

/** GET /api/v1/users/:username (public) */
export async function getPublicProfile(req: Request, res: Response): Promise<void> {
  // Usernames are stored in lower case, so /users/Ada finds "ada". Anything that can't be a
  // username gets the same 404 as an unknown one, without a database query.
  const username = String(req.params.username).toLowerCase();
  if (!isPossibleUsername(username)) throw profileNotFound();

  const profile = await usersService.getPublicProfile(username);
  if (!profile) throw profileNotFound();
  sendProfile(res, profile);
}

/** GET /api/v1/users/me/profile (access token) */
export async function getOwnProfile(req: Request, res: Response): Promise<void> {
  const profile = await usersService.getOwnProfile(authOf(req).userId);
  if (!profile) throw sessionEnded();
  sendProfile(res, profile);
}

/** PATCH /api/v1/users/me/profile (access token) */
export async function updateOwnProfile(req: Request, res: Response): Promise<void> {
  const update = profileUpdateSchema.parse(req.body);
  const { userId } = authOf(req);
  await enforceRateLimits([{ rule: RATE_LIMITS.profileSavePerUser, key: userKey(userId) }]);

  const profile = await usersService.updateOwnProfile(userId, update);
  if (!profile) throw sessionEnded();

  // Which fields changed, never what they contain.
  req.log.info(
    { event: 'users.profile_updated', userId, fields: Object.keys(update) },
    'Profile updated',
  );
  sendProfile(res, profile);
}

/** PUT /api/v1/users/me/skills (access token): the complete, ordered list replaces the stored one. */
export async function replaceOwnSkills(req: Request, res: Response): Promise<void> {
  const { skills } = skillsUpdateSchema.parse(req.body);
  const { userId } = authOf(req);
  await enforceRateLimits([{ rule: RATE_LIMITS.profileSavePerUser, key: userKey(userId) }]);

  const result = await usersService.replaceOwnSkills(userId, skills);
  if (!result) throw sessionEnded();

  req.log.info(
    {
      event: 'users.skills_replaced',
      userId,
      count: result.skills.length,
      created: result.created,
    },
    'Skills replaced',
  );
  const body: ApiSuccess<SkillList> = { success: true, data: { skills: result.skills } };
  res.json(body);
}
