import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate';
import * as comments from './comments.controller';

/**
 * /api/v1/comments. Reading is public; deleting needs the access token, and the rule (the
 * comment's author or the post's author) is part of the DELETE's SQL. A post's comments are
 * listed and written at /posts/:id/comments (posts.routes.ts).
 */
export const commentsRouter = Router();

commentsRouter.get('/:id', comments.getComment);
commentsRouter.get('/:id/replies', comments.listReplies);
commentsRouter.delete('/:id', authenticate, comments.deleteComment);
