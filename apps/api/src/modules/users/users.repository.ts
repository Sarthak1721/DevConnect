import type { EducationEntry, ExperienceEntry, Skill, SocialLinks } from '@devconnect/shared';
import { eq, sql, type SQL } from 'drizzle-orm';
import { db, type Executor, type Transaction } from '../../db/client';
import { profiles, userSkills, users } from '../../db/schema';
import { AUTHOR_COLUMNS } from '../../db/sql-helpers';

/**
 * Every SQL statement of the users module: profiles and each user's list of skills. The skills
 * vocabulary itself belongs to the skills module (modules/skills/skills.repository.ts).
 *
 * Written as SQL through Drizzle's `sql` tag: each ${value} is sent as a bound parameter, never
 * pasted into the text. Ownership comes from the access token: every write says
 * `where user_id = ${userId}` with the caller's own id.
 */

/** One profile as the database returns it (raw SQL rows keep the database's column names). */
export type ProfileRow = {
  username: string;
  name: string;
  avatar_url: string | null;
  /** Whether avatar_url is an uploaded photo; only the owner is told (toOwnProfile). */
  has_own_avatar: boolean;
  joined_at: string;
  headline: string | null;
  bio: string | null;
  location: string | null;
  portfolio_url: string | null;
  social_links: SocialLinks;
  experience: ExperienceEntry[];
  education: EducationEntry[];
  skills: Skill[];
  follower_count: number;
  following_count: number;
  post_count: number;
  /** The linked GitHub account's public part, or null (see selectProfile). */
  github: {
    login: string;
    last_synced_at: string | null;
    repositories: {
      name: string;
      description: string | null;
      html_url: string;
      language: string | null;
      stars: number;
      forks: number;
      pushed_on: string | null;
    }[];
  } | null;
};

/**
 * The whole public profile in one statement: the user, their profile row and their skills in the
 * order they chose. The columns are listed one by one, so email, password_hash and
 * avatar_public_id can't slip in. LEFT JOIN profiles: a user without a profile row (registration
 * always creates one, but nothing else guarantees it) still gets a page, with empty fields.
 *
 * The skills come from a LATERAL subquery that reads user_skills through the unique
 * (user_id, position) index, already in display order.
 *
 * The GitHub part (Phase 5) is a second LATERAL subquery: the linked account (by its primary key,
 * user_id) and at most 6 of its repositories, chosen here, where the rule lives:
 *   - shown: featured ones, and any that is neither a fork nor archived;
 *   - order: featured first, then most stars, then most recent push, then GitHub's id (so ties
 *     always come out the same way).
 * The inner subquery picks the 6 rows (LIMIT needs its own ORDER BY); jsonb_agg repeats the order,
 * because SQL doesn't promise to keep a subquery's order. Only public fields are selected: no
 * ids, no is_fork/is_pinned flags. Dates are formatted in UTC by Postgres, so no time zone of
 * the API or the browser can shift a day.
 */
function selectProfile(where: SQL): SQL {
  return sql`
    select ${AUTHOR_COLUMNS}, u.avatar_url is not null as has_own_avatar,
           u.follower_count, u.following_count, u.post_count,
           to_char(u.created_at at time zone 'UTC', 'YYYY-MM-DD') as joined_at,
           p.headline, p.bio, p.location, p.portfolio_url,
           coalesce(p.social_links, '{}'::jsonb) as social_links,
           coalesce(p.experience, '[]'::jsonb) as experience,
           coalesce(p.education, '[]'::jsonb) as education,
           coalesce(s.skills, '[]'::jsonb) as skills,
           g.github
      from users as u
      left join profiles as p on p.user_id = u.id
      left join lateral (
        select jsonb_agg(jsonb_build_object('name', sk.name, 'slug', sk.slug)
                         order by us.position) as skills
          from user_skills as us
          join skills as sk on sk.id = us.skill_id
         where us.user_id = u.id
      ) as s on true
      left join lateral (
        select jsonb_build_object(
                 'login', ga.login,
                 'last_synced_at',
                   to_char(ga.last_synced_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
                 'repositories', coalesce((
                   select jsonb_agg(
                            jsonb_build_object(
                              'name', r.name,
                              'description', r.description,
                              'html_url', r.html_url,
                              'language', r.language,
                              'stars', r.stargazers_count,
                              'forks', r.forks_count,
                              'pushed_on', to_char(r.pushed_at at time zone 'UTC', 'YYYY-MM-DD'))
                            order by r.is_pinned desc, r.stargazers_count desc,
                                     r.pushed_at desc nulls last, r.github_repo_id)
                     from (
                       select gr.name, gr.description, gr.html_url, gr.language,
                              gr.stargazers_count, gr.forks_count, gr.pushed_at,
                              gr.is_pinned, gr.github_repo_id
                         from github_repositories as gr
                        where gr.user_id = ga.user_id
                          and (gr.is_pinned or (not gr.is_fork and not gr.is_archived))
                        order by gr.is_pinned desc, gr.stargazers_count desc,
                                 gr.pushed_at desc nulls last, gr.github_repo_id
                        limit 6
                     ) as r
                 ), '[]'::jsonb)
               ) as github
          from github_accounts as ga
         where ga.user_id = u.id
      ) as g on true
     where ${where}
  `;
}

/** The profile of `username` (lower case), or undefined. */
export async function findProfileByUsername(username: string): Promise<ProfileRow | undefined> {
  const { rows } = await db.execute<ProfileRow>(selectProfile(sql`u.username = ${username}`));
  return rows[0];
}

/** The profile of the user with this id, or undefined. Accepts a transaction, to read its own writes. */
export async function findProfileByUserId(
  executor: Executor,
  userId: string,
): Promise<ProfileRow | undefined> {
  const { rows } = await executor.execute<ProfileRow>(selectProfile(sql`u.id = ${userId}`));
  return rows[0];
}

// ---------------------------------------------------------------------------------------------
// Writes (always inside the caller's transaction)
// ---------------------------------------------------------------------------------------------

/**
 * Locks the caller's users row until the transaction ends, and says whether it exists.
 *
 * Two writes by the same person (two tabs saving at once) then run one after the other instead of
 * interleaving: without it, two concurrent "replace my skills" could both delete the old rows and
 * then collide on the (user_id, position) index. FOR NO KEY UPDATE rather than FOR UPDATE: it
 * still lets other tables insert rows that reference this user (their foreign key check takes a
 * KEY SHARE lock, which FOR UPDATE would block).
 */
export async function lockUser(tx: Transaction, userId: string): Promise<boolean> {
  const { rows } = await tx.execute(
    sql`select id from users where id = ${userId} for no key update`,
  );
  return rows.length > 0;
}

export async function updateName(tx: Transaction, userId: string, name: string): Promise<void> {
  await tx.update(users).set({ name }).where(eq(users.id, userId));
}

export type ProfileFields = Partial<
  Pick<
    typeof profiles.$inferInsert,
    'headline' | 'bio' | 'location' | 'portfolioUrl' | 'socialLinks' | 'experience' | 'education'
  >
>;

/**
 * Writes the given profile fields, and only those. An upsert: if the profile row is missing
 * (registration always creates it, but nothing else guarantees that), it is created with these
 * fields and the defaults, instead of the request failing with a confusing 404.
 */
export async function upsertProfile(
  tx: Transaction,
  userId: string,
  fields: ProfileFields,
): Promise<void> {
  await tx
    .insert(profiles)
    .values({ userId, ...fields })
    .onConflictDoUpdate({ target: profiles.userId, set: { ...fields, updatedAt: sql`now()` } });
}

/**
 * Replaces the user's skills with `skillIds`, in that order (positions 0…n-1).
 *
 * Delete and insert rather than updating positions in place: the unique (user_id, position) index
 * is checked after every row and can't be deferred to the end of the statement (an index, unlike a
 * constraint, can't be DEFERRABLE), so swapping two skills with UPDATEs collides halfway through.
 * At most 20 rows, inside the caller's transaction: atomic, and simple to read.
 */
export async function replaceUserSkills(
  tx: Transaction,
  userId: string,
  skillIds: readonly string[],
): Promise<void> {
  await tx.delete(userSkills).where(eq(userSkills.userId, userId));
  if (skillIds.length === 0) return;
  await tx
    .insert(userSkills)
    .values(skillIds.map((skillId, position) => ({ userId, skillId, position })));
}
