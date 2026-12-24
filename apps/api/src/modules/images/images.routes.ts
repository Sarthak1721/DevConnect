import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate';
import * as images from './images.controller';

/** /api/v1/images. The profile photo's routes are in users.routes.ts, with the other /me data. */
export const imagesRouter = Router();

imagesRouter.post('/', authenticate, images.uploadPostImage);
