import { Router } from 'express';
import { authRouter } from './modules/auth/auth.routes';
import { commentsRouter } from './modules/comments/comments.routes';
import { githubRouter } from './modules/github/github.routes';
import { healthRouter } from './modules/health/health.routes';
import { imagesRouter } from './modules/images/images.routes';
import { feedRouter, postsRouter } from './modules/posts/posts.routes';
import { searchRouter } from './modules/search/search.routes';
import { skillsRouter } from './modules/skills/skills.routes';
import { usersRouter } from './modules/users/users.routes';

/**
 * Every versioned API route, mounted under /api/v1 in app.ts.
 * Each feature module (auth, users, posts, ...) adds one line here as it is built.
 */
export const apiRouter = Router();

apiRouter.use('/health', healthRouter);
apiRouter.use('/auth', authRouter);
apiRouter.use('/users', usersRouter);
apiRouter.use('/skills', skillsRouter);
apiRouter.use('/github', githubRouter);
apiRouter.use('/posts', postsRouter);
apiRouter.use('/feed', feedRouter);
apiRouter.use('/comments', commentsRouter);
apiRouter.use('/images', imagesRouter);
apiRouter.use('/search', searchRouter);
