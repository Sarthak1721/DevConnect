import {
  encodePeopleSearchCursor,
  encodePostSearchCursor,
  type FoundPerson,
  type PeopleSearchQuery,
  type PostSearchQuery,
} from '@devconnect/shared';
import { type PostList, toPost } from '../posts/posts.service';
import * as people from './people.repository';
import { type PeopleText, possibleSkillKeys, toPeopleTerms } from './people-words';
import * as repo from './search.repository';

/** The search use cases, free of HTTP. */

export type PostSearchResult = { outcome: 'found'; list: PostList } | { outcome: 'too_general' };

/**
 * One page of matching posts. Too general: the search holds only very common words, or only words to
 * leave out. Asked in a second query, and only when the first page is empty.
 */
export async function searchPosts(input: PostSearchQuery): Promise<PostSearchResult> {
  const { q, sort, cursor, limit } = input;
  const rows = await repo.searchPosts(q, sort, cursor, limit + 1);
  if (rows.length === 0 && !cursor && !(await repo.isSearchable(q))) {
    return { outcome: 'too_general' };
  }
  const shown = rows.slice(0, limit);
  const last = shown.at(-1);
  const nextCursor =
    rows.length > limit && last
      ? encodePostSearchCursor({ score: last.score, createdAt: last.created_at, id: last.id })
      : null;
  return { outcome: 'found', list: { posts: shown.map(toPost), nextCursor } };
}

export type PeopleSearchResult =
  | { outcome: 'found'; people: FoundPerson[]; nextCursor: string | null }
  | { outcome: 'too_many_words' };

/** One page of people who match every word. `text` is q as readPeopleText() read it. */
export async function searchPeople(
  text: PeopleText,
  { cursor, limit }: Pick<PeopleSearchQuery, 'cursor' | 'limit'>,
): Promise<PeopleSearchResult> {
  const terms = toPeopleTerms(text, await people.findSkillKeys(possibleSkillKeys(text)));
  if (terms === 'too_many_words') return { outcome: 'too_many_words' };

  const rows = await people.searchPeople(text.text, terms, cursor, limit + 1);
  const shown = rows.slice(0, limit);
  const last = shown.at(-1);
  const nextCursor =
    rows.length > limit && last
      ? encodePeopleSearchCursor({
          score: last.score,
          followerCount: last.follower_count,
          username: last.username,
        })
      : null;
  return { outcome: 'found', people: shown.map(toFoundPerson), nextCursor };
}

function toFoundPerson(row: people.FoundPersonRow): FoundPerson {
  return {
    username: row.username,
    name: row.name,
    headline: row.headline,
    avatarUrl: row.avatar_url,
    skills: row.skills,
  };
}
