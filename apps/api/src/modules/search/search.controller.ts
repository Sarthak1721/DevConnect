import {
  type ApiSuccess,
  type ListMeta,
  type Post,
  postSearchQuerySchema,
} from '@devconnect/shared';
import type { Request, Response } from 'express';
import { AppError } from '../../lib/errors';
import { enforceRateLimits, ipKey, RATE_LIMITS } from '../../lib/rate-limit';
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
