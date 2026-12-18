import type { EducationEntry, ExperienceEntry, Skill, SocialLinks } from '@devconnect/shared';
import { eq, sql, type SQL } from 'drizzle-orm';
import { db, type Executor, type Transaction } from '../../db/client';
import { profiles, userSkills, users } from '../../db/schema';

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
