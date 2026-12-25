import { SKILL_SEARCH_LIMIT, type Skill } from '@devconnect/shared';
import { inArray, sql } from 'drizzle-orm';
import { db, type Transaction } from '../../db/client';
import { skills } from '../../db/schema';

/**
 * The skills vocabulary: one row per distinct skill, identified by its slug. Which user has which
 * skill (user_skills) belongs to the users module.
 */

export type SkillRow = Skill & { id: string };

/**
 * Find-or-create: makes sure every skill in the list exists, and returns them all.
 *
 * INSERT … ON CONFLICT (slug) DO NOTHING, then a plain SELECT: when the slug already exists, the
 * stored row wins, display name included ("node.JS" reuses "Node.js"). Two people adding the same
 * new skill at the same moment is fine too: the second INSERT waits for the first transaction,
 * then does nothing, and its SELECT (a new statement, so a new snapshot) sees the committed row.
 *
 * `created` is how many rows were new: logged, so that a flood of invented skills shows (one
 * person can save 60 times per 15 minutes: RATE_LIMITS.profileSavePerUser).
 */
export async function ensureSkills(
  tx: Transaction,
  wanted: readonly Skill[],
): Promise<{ rows: SkillRow[]; created: number }> {
  if (wanted.length === 0) return { rows: [], created: 0 };

  const inserted = await tx
    .insert(skills)
    .values(wanted.map(({ name, slug }) => ({ name, slug })))
    .onConflictDoNothing({ target: skills.slug })
    .returning({ id: skills.id });

  const rows = await tx
    .select({ id: skills.id, name: skills.name, slug: skills.slug })
    .from(skills)
    .where(
      inArray(
        skills.slug,
        wanted.map((skill) => skill.slug),
      ),
    );
  return { rows, created: inserted.length };
}

/** Escapes LIKE's wildcards, so a search for "100%" looks for a percent sign. */
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/**
 * Autocomplete: names containing the query, best matches first: the exact name, then names that
 * start with it, then by trigram similarity, then alphabetically. ILIKE '%…%' is served by the
 * trigram index skills_name_trgm_idx once the query has 3 characters; shorter ones scan the
 * vocabulary, which stays small. Finding people by skill is another query (modules/search).
 */
export async function searchSkills(query: string): Promise<Skill[]> {
  const escaped = escapeLike(query);
  const { rows } = await db.execute<Skill>(sql`
    select name, slug
      from skills
     where name ilike ${`%${escaped}%`}
     order by lower(name) = lower(${query}) desc,
              name ilike ${`${escaped}%`} desc,
              similarity(name, ${query}) desc,
              name
     limit ${SKILL_SEARCH_LIMIT}
  `);
  return rows;
}
