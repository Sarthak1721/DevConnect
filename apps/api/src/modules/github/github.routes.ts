import cookieParser from 'cookie-parser';
import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate';
import { requireTrustedOrigin } from '../../middleware/require-trusted-origin';
import * as githubController from './github.controller';

/**
 * /api/v1/github: the OAuth link flow (docs/auth.md). The editor's GitHub endpoints act on the
 * caller's own data and live under /users/me/github (users.routes.ts).
 *
 *   POST /link      access token + trusted Origin: it sets the binding cookie, and a cookie set by
 *                   a request another site could trigger is exactly what the Origin check stops
 *   GET  /callback  no access token: the browser arrives from GitHub with code, state and the
 *                   binding cookie
 */
export const githubRouter = Router();

// Fills req.cookies for the callback (the binding cookie's Path is the callback alone).
githubRouter.use(cookieParser());

githubRouter.post('/link', authenticate, requireTrustedOrigin, githubController.startLink);
githubRouter.get('/callback', githubController.callback);
