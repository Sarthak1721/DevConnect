import { Router } from 'express';
import * as skills from './skills.controller';

/** /api/v1/skills: the shared skills vocabulary. Public: it holds no personal data. */
export const skillsRouter = Router();

skillsRouter.get('/', skills.search);
