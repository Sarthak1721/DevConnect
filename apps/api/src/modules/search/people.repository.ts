import { FOUND_PERSON_SKILLS, type PeopleSearchCursor } from '@devconnect/shared';
import { sql, type SQL } from 'drizzle-orm';
import { db } from '../../db/client';
import { avatarUrlOf } from '../../db/sql-helpers';
import type { PeopleTerm } from './people-words';

/** The SQL of the people search (docs/adr/0029). Every ${value} is a bound parameter. */

/** Of the given keys, the ones that are a skill's slug without its hyphens. */
export async function findSkillKeys(keys: readonly string[]): Promise<Set<string>> {
  if (keys.length === 0) return new Set();
  const { rows } = await db.execute<{ key: string }>(sql`
    select distinct replace(slug, '-', '') as key
      from skills
     where replace(slug, '-', '') = any(${sql.param(keys)}::text[])
  `);
  return new Set(rows.map((row) => row.key));
}

/**
 * How well a term fits a person's name or username, up to 1000. At most 900 when the term is exactly
 * a skill: "ruby" lists the people who know Ruby before somebody called Ruby.
 */
const NAME_SCORE = sql`
  least(round(greatest(word_similarity(t.word, u.name), word_similarity(t.word, u.username)) * 1000),
        case when t.exact then 900 else 1000 end)::int`;

/** How well a term fits a similar skill: always below an exact one. */
const SIMILAR_SKILL_SCORE = sql`least(round(word_similarity(t.word, s.name) * 1000), 900)::int`;

export type FoundPersonRow = {
  username: string;
  name: string;
  headline: string | null;
  avatar_url: string | null;
  skills: string[];
  score: number;
  follower_count: number;
};

/**
 * One page of the people who match EVERY term, the best first; then more followers, then username.
 *
 *  - Two trigram operators, both served by the trigram indexes. <% (similarity 0.6) finds parts of
 *    words and small typos. <<% (0.5, whole words only) also finds typos such as "sharthak", and is
 *    used from 5 letters up: a short word would match far too much. Each has a branch of its own,
 *    because an OR with a length check in it would keep Postgres from using the indexes.
 *  - A term counts once per person, with its best hit; the terms' scores are added up.
 *  - Never searched, never answered: the email address and the user's id.
 *
 * Exported for scripts/bench-search.ts, which measures exactly this query.
 */
export function searchPeopleQuery(
  text: string,
  terms: readonly PeopleTerm[],
  cursor: PeopleSearchCursor | undefined,
  limit: number,
): SQL {
  const words = sql.param(terms.map((term) => term.word));
  const keys = sql.param(terms.map((term) => term.key));
  const exact = sql.param(terms.map((term) => term.exact));
  const after = cursor
    ? sql`where (score, follower_count, username)
              < (${cursor.score}::int, ${cursor.followerCount}::int, ${cursor.username}::text)`
    : sql``;
  return sql`
    with term as materialized (
      select t.ord, t.word, t.key, t.exact
        from unnest(${words}::text[], ${keys}::text[], ${exact}::boolean[])
             with ordinality as t(word, key, exact, ord)
    ), skill as materialized (
      select t.ord, s.id, 1000 as score
        from term as t join skills as s on replace(s.slug, '-', '') = t.key
       where t.exact
      union all
      select t.ord, s.id, ${SIMILAR_SKILL_SCORE}
        from term as t join skills as s on t.word <% s.name
       where not t.exact
      union all
      select t.ord, s.id, ${SIMILAR_SKILL_SCORE}
        from term as t join skills as s on t.word <<% s.name
       where not t.exact and char_length(t.word) >= 5
    ), hit as (
      select t.ord, u.id as user_id, ${NAME_SCORE} as score
        from term as t join users as u on t.word <% u.name or t.word <% u.username
      union all
      select t.ord, u.id, ${NAME_SCORE}
        from term as t join users as u on t.word <<% u.name or t.word <<% u.username
       where char_length(t.word) >= 5
      union all
      select k.ord, us.user_id, k.score
        from skill as k join user_skills as us on us.skill_id = k.id
    ), person as (
      select user_id, sum(score)::int as score
        from (select user_id, ord, max(score) as score from hit group by user_id, ord) as best
       group by user_id
      having count(*) = ${terms.length}::int
    ), ranked as (
      select u.id, u.username, u.follower_count,
             p.score + case when u.username = ${text} then 10000 else 0 end as score
        from person as p join users as u on u.id = p.user_id
    ), page as (
      select id, username, follower_count, score
        from ranked
       ${after}
       order by score desc, follower_count desc, username desc
       limit ${limit}
    )
    select u.username, u.name, pr.headline, ${avatarUrlOf(sql`u`)} as avatar_url,
           page.score, page.follower_count,
           coalesce((
             select jsonb_agg(x.name order by x.matched desc, x.position)
               from (select s.name, us.position,
                            us.skill_id in (select k.id from skill as k) as matched
                       from user_skills as us join skills as s on s.id = us.skill_id
                      where us.user_id = page.id
                      order by matched desc, us.position
                      limit ${FOUND_PERSON_SKILLS}) as x
           ), '[]'::jsonb) as skills
      from page
      join users as u on u.id = page.id
      left join profiles as pr on pr.user_id = u.id
     order by page.score desc, page.follower_count desc, page.username desc
  `;
}

export async function searchPeople(
  text: string,
  terms: readonly PeopleTerm[],
  cursor: PeopleSearchCursor | undefined,
  limit: number,
): Promise<FoundPersonRow[]> {
  const { rows } = await db.execute<FoundPersonRow>(searchPeopleQuery(text, terms, cursor, limit));
  return rows;
}
