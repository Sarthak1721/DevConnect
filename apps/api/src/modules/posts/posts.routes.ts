import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate';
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
