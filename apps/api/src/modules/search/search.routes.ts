import { Router } from 'express';
import * as search from './search.controller';

/** /api/v1/search (Phase 11): public, limited per IP address. */
export const searchRouter = Router();

searchRouter.get('/posts', search.searchPosts);
searchRouter.get('/people', search.searchPeople);
