import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate';
import * as comments from '../comments/comments.controller';
import * as posts from './posts.controller';

/**
 * /api/v1/posts. Reading is public; writing needs the access token (Authorization header, no
 * cookie, so no Origin check), and the author check is part of each write's SQL. One author's
 * list lives at /users/:username/posts (users.routes.ts).
 */
export const postsRouter = Router();

postsRouter.get('/', posts.listLatest);
postsRouter.post('/', authenticate, posts.createPost);
postsRouter.get('/:id', posts.getPost);
postsRouter.patch('/:id', authenticate, posts.editPost);
postsRouter.delete('/:id', authenticate, posts.deletePost);
// The caller's like (Phase 7): PUT and DELETE, both idempotent (docs/adr/0021).
postsRouter.put('/:id/like', authenticate, posts.likePost);
postsRouter.delete('/:id/like', authenticate, posts.unlikePost);
// A post's comments (Phase 7): handled by the comments module.
postsRouter.get('/:id/comments', comments.listForPost);
postsRouter.post('/:id/comments', authenticate, comments.createComment);

/** /api/v1/feed (Phase 9): the caller's personalized feed, a list of posts like the others. */
export const feedRouter = Router();

feedRouter.get('/', authenticate, posts.listFeed);
