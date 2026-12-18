import type { EducationEntry, ExperienceEntry, Skill, SocialLinks } from '@devconnect/shared';
import { sql, type SQL } from 'drizzle-orm';
import { db, type Executor } from '../../db/client';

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
  joined_at: string;
  headline: string | null;
  bio: string | null;
  location: string | null;
  portfolio_url: string | null;
  social_links: SocialLinks;
  experience: ExperienceEntry[];
  education: EducationEntry[];
  skills: Skill[];
};

/**
 * The whole public profile in one statement: the user, their profile row and their skills in the
 * order they chose. The columns are listed one by one, so email, password_hash and
 * avatar_public_id can't slip in. LEFT JOIN profiles: a user without a profile row (registration
 * always creates one, but nothing else guarantees it) still gets a page, with empty fields.
 *
 * The skills come from a LATERAL subquery that reads user_skills through the unique
 * (user_id, position) index, already in display order.
 */
function selectProfile(where: SQL): SQL {
  return sql`
    select u.username, u.name, u.avatar_url,
           to_char(u.created_at at time zone 'UTC', 'YYYY-MM-DD') as joined_at,
           p.headline, p.bio, p.location, p.portfolio_url,
           coalesce(p.social_links, '{}'::jsonb) as social_links,
           coalesce(p.experience, '[]'::jsonb) as experience,
           coalesce(p.education, '[]'::jsonb) as education,
           coalesce(s.skills, '[]'::jsonb) as skills
      from users as u
      left join profiles as p on p.user_id = u.id
      left join lateral (
        select jsonb_agg(jsonb_build_object('name', sk.name, 'slug', sk.slug)
                         order by us.position) as skills
          from user_skills as us
          join skills as sk on sk.id = us.skill_id
         where us.user_id = u.id
      ) as s on true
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
