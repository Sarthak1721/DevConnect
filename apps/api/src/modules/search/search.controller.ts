import {
  type ApiSuccess,
  type FoundPerson,
  type ListMeta,
  peopleSearchQuerySchema,
  type Post,
  postSearchQuerySchema,
} from '@devconnect/shared';
import type { Request, Response } from 'express';
import { AppError } from '../../lib/errors';
import { enforceRateLimits, ipKey, RATE_LIMITS } from '../../lib/rate-limit';
import { MAX_PEOPLE_WORDS, type PeopleTextProblem, readPeopleText } from './people-words';
import * as searchService from './search.service';

/**
 * The HTTP side of search: public, nothing cached. What someone searched for is never logged; the
 * request's own log line drops the query string too (http-logger.ts).
 */

/** 400 for a search text that is well-formed but can't be searched. */
function searchRefused(message: string): AppError {
  return new AppError(400, 'VALIDATION_ERROR', message, { details: [{ path: 'q', message }] });
}

/** Both searches count together. Called after validation: a mistake costs no attempt. */
function countSearch(req: Request): Promise<void> {
  return enforceRateLimits([{ rule: RATE_LIMITS.searchPerIp, key: ipKey(req) }]);
}

/** GET /api/v1/search/posts?q&sort&cursor&limit (public) */
export async function searchPosts(req: Request, res: Response): Promise<void> {
  const input = postSearchQuerySchema.parse(req.query);
  await countSearch(req);

  const result = await searchService.searchPosts(input);
  if (result.outcome === 'too_general') {
    throw searchRefused(
      "Add a more specific word. Very common words, or only words to leave out, can't be searched.",
    );
  }
  const body: ApiSuccess<Post[], ListMeta> = {
    success: true,
    data: result.list.posts,
    meta: { nextCursor: result.list.nextCursor },
  };
  res.json(body);
}

const PEOPLE_TEXT_MESSAGES: Record<PeopleTextProblem, string> = {
  email: "Email addresses can't be searched. Use a name, a username or a skill.",
  no_words: 'Use at least one letter or digit.',
};

/** GET /api/v1/search/people?q&cursor&limit (public) */
export async function searchPeople(req: Request, res: Response): Promise<void> {
  const input = peopleSearchQuerySchema.parse(req.query);
  const text = readPeopleText(input.q);
  if (typeof text === 'string') throw searchRefused(PEOPLE_TEXT_MESSAGES[text]);
  // The limit on words needs the database (a long skill name is fine), so it's counted.
  await countSearch(req);

  const result = await searchService.searchPeople(text, input);
  if (result.outcome === 'too_many_words') {
    throw searchRefused(`Search for people with at most ${MAX_PEOPLE_WORDS} words.`);
  }
  const body: ApiSuccess<FoundPerson[], ListMeta> = {
    success: true,
    data: result.people,
    meta: { nextCursor: result.nextCursor },
  };
  res.json(body);
}
