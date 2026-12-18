import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate';
import * as users from './users.controller';

/**
 * /api/v1/users. The /me routes act on the caller's own data, identified by the access token in
 * the Authorization header. No cookie is involved, so they need no Origin (CSRF) check: a browser
 * never attaches that header to a request by itself.
 *
 * "me" can never be a username (the 3-character minimum), so /users/me/... and /users/:username
 * share this router without ambiguity. The /me routes are listed first all the same.
 */
export const usersRouter = Router();

usersRouter.get('/me/profile', authenticate, users.getOwnProfile);
usersRouter.patch('/me/profile', authenticate, users.updateOwnProfile);
usersRouter.put('/me/skills', authenticate, users.replaceOwnSkills);
usersRouter.get('/:username', users.getPublicProfile);
