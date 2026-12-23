import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate';
import * as github from '../github/github.controller';
import * as posts from '../posts/posts.controller';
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
// The linked GitHub account (Phase 5): handled by the github module, addressed like other /me data.
usersRouter.get('/me/github', authenticate, github.getStatus);
usersRouter.delete('/me/github', authenticate, github.unlink);
usersRouter.post('/me/github/sync', authenticate, github.sync);
usersRouter.put('/me/github/featured', authenticate, github.setFeatured);
// Likes and live counts of a page of posts, for this viewer (Phase 7, docs/adr/0021).
usersRouter.get('/me/post-states', authenticate, posts.getPostStates);
usersRouter.get('/:username', users.getPublicProfile);
// One author's posts (Phase 6): handled by the posts module.
usersRouter.get('/:username/posts', posts.listByAuthor);
