import { type ApiSuccess, type SkillList, skillSearchQuerySchema } from '@devconnect/shared';
import type { Request, Response } from 'express';
import * as skillsRepository from './skills.repository';

/** GET /api/v1/skills?query=… (public): autocomplete over the skills vocabulary. */
export async function search(req: Request, res: Response): Promise<void> {
  const { query } = skillSearchQuerySchema.parse(req.query);
  const body: ApiSuccess<SkillList> = {
    success: true,
    data: { skills: await skillsRepository.searchSkills(query) },
  };
  res.json(body);
}
