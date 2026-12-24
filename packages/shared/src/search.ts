import { z } from 'zod';
import { isPossibleUsername } from './auth';
import {
  CURSOR_MESSAGE,
  decodeCursorText,
  encodeCursorText,
  isCursorInstant,
  isPossibleUuid,
  keysetQuerySchema,
  readCursorInt,
} from './pagination';
import { findTextProblem } from './text';

/** Search (Phase 11): posts by their words (docs/adr/0028), people by name or skill (0029). */

/** At most this many characters (code points) in a search. */
export const SEARCH_MAX_LENGTH = 100;

/** The search text as both sides use it: trimmed, and every run of whitespace is one space. */
export function normalizeSearchText(raw: string): string {
  return raw.replace(/\s+/gu, ' ').trim();
}

const EMPTY_MESSAGE = 'Type something to search for.';

export const searchTextSchema = z
  .string({ error: EMPTY_MESSAGE })
  .overwrite(normalizeSearchText)
  .check((ctx) => {
    const problem =
      ctx.value === '' ? EMPTY_MESSAGE : findTextProblem(ctx.value, { max: SEARCH_MAX_LENGTH });
    if (problem) ctx.issues.push({ code: 'custom', message: problem, input: ctx.value });
  });

// ---------------------------------------------------------------------------------------------
// Posts
// ---------------------------------------------------------------------------------------------

export const POST_SEARCH_SORTS = ['best', 'newest'] as const;
export type PostSearchSort = (typeof POST_SEARCH_SORTS)[number];

/** The last post of a page. The score is always 0 when the newest posts come first. */
export type PostSearchCursor = { score: number; createdAt: string; id: string };

export function encodePostSearchCursor({ score, createdAt, id }: PostSearchCursor): string {
  return encodeCursorText([score, createdAt, id]);
}

export function decodePostSearchCursor(value: string): PostSearchCursor | null {
  const [first, createdAt, id] = decodeCursorText(value, 3) ?? [];
  if (first === undefined || createdAt === undefined || id === undefined) return null;
  const score = readCursorInt(first);
  if (score === null || !isCursorInstant(createdAt) || !isPossibleUuid(id)) return null;
  return { score, createdAt, id };
}

/** Query string of GET /search/posts. */
export const postSearchQuerySchema = keysetQuerySchema(decodePostSearchCursor)
  .extend({
    q: searchTextSchema,
    sort: z.enum(POST_SEARCH_SORTS, { error: 'Use best or newest.' }).default('best'),
  })
  .check((ctx) => {
    // A page of best matches can't be continued as a page of newest posts.
    if (ctx.value.sort === 'newest' && ctx.value.cursor && ctx.value.cursor.score !== 0) {
      ctx.issues.push({
        code: 'custom',
        message: CURSOR_MESSAGE,
        path: ['cursor'],
        input: ctx.value.cursor,
      });
    }
  });

export type PostSearchQuery = z.output<typeof postSearchQuerySchema>;

// ---------------------------------------------------------------------------------------------
// People
// ---------------------------------------------------------------------------------------------

/** The most skills a found person is shown with. */
export const FOUND_PERSON_SKILLS = 5;

/** One person in the results: no user id and no email. */
export const foundPersonSchema = z.object({
  username: z.string(),
  name: z.string(),
  headline: z.string().nullable(),
  avatarUrl: z.string().nullable(),
  /** Skill names: the ones searched for first, then in their owner's order. */
  skills: z.array(z.string()),
});

export type FoundPerson = z.infer<typeof foundPersonSchema>;

/** The last person of a page. User ids never leave the API, so the username breaks ties. */
export type PeopleSearchCursor = { score: number; followerCount: number; username: string };

export function encodePeopleSearchCursor(cursor: PeopleSearchCursor): string {
  return encodeCursorText([cursor.score, cursor.followerCount, cursor.username]);
}

export function decodePeopleSearchCursor(value: string): PeopleSearchCursor | null {
  const [first, second, username] = decodeCursorText(value, 3) ?? [];
  if (first === undefined || second === undefined || username === undefined) return null;
  const score = readCursorInt(first);
  const followerCount = readCursorInt(second);
  if (score === null || followerCount === null || !isPossibleUsername(username)) return null;
  return { score, followerCount, username };
}

/** Query string of GET /search/people. */
export const peopleSearchQuerySchema = keysetQuerySchema(decodePeopleSearchCursor).extend({
  q: searchTextSchema,
});

export type PeopleSearchQuery = z.output<typeof peopleSearchQuerySchema>;
