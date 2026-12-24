import type {
  EducationEntry,
  ExperienceEntry,
  OwnProfile,
  ProfileUpdate,
  PublicProfile,
  Skill,
} from '@devconnect/shared';
import { db } from '../../db/client';
import { githubProfileUrl } from '../github/github.repository';
import * as skillsRepository from '../skills/skills.repository';
import * as repo from './users.repository';

/**
 * The profile use cases, free of HTTP (no req, no res). The controller validates the input and
 * shapes the response; these functions decide what happens.
 */

/**
 * Builds the public profile from a database row, field by field: adding a column to the query can
 * never put it in a response by accident.
 */
export function toPublicProfile(row: repo.ProfileRow): PublicProfile {
  return {
    username: row.username,
    name: row.name,
    avatarUrl: row.avatar_url,
    joinedAt: row.joined_at,
    headline: row.headline,
    bio: row.bio,
    location: row.location,
    portfolioUrl: row.portfolio_url,
    socialLinks: row.social_links,
    experience: row.experience,
    education: row.education,
    skills: row.skills,
    followerCount: row.follower_count,
    followingCount: row.following_count,
    postCount: row.post_count,
    github: row.github && {
      login: row.github.login,
      profileUrl: githubProfileUrl(row.github.login),
      lastSyncedAt: row.github.last_synced_at,
      repositories: row.github.repositories.map((repository) => ({
        name: repository.name,
        description: repository.description,
        htmlUrl: repository.html_url,
        language: repository.language,
        stars: repository.stars,
        forks: repository.forks,
        pushedOn: repository.pushed_on,
      })),
    },
  };
}

/** The same for its owner, who also needs to know whether the photo is one they can remove. */
export function toOwnProfile(row: repo.ProfileRow): OwnProfile {
  return { ...toPublicProfile(row), hasOwnAvatar: row.has_own_avatar };
}

/** Anyone's profile, by (lower-case) username. */
export async function getPublicProfile(username: string): Promise<PublicProfile | undefined> {
  const row = await repo.findProfileByUsername(username);
  return row && toPublicProfile(row);
}

/** The caller's own profile, for the editor. Undefined if the account no longer exists. */
export async function getOwnProfile(userId: string): Promise<OwnProfile | undefined> {
  const row = await repo.findProfileByUserId(db, userId);
  return row && toOwnProfile(row);
}

// ---------------------------------------------------------------------------------------------
// Updates
// ---------------------------------------------------------------------------------------------

/**
 * Experience as stored: current roles (no end date) first, then the most recent start, then the
 * most recent end. 'YYYY-MM' strings compare like the months they name. Array.prototype.sort is
 * stable, so entries that tie keep the order the person gave them.
 */
export function sortExperience(entries: readonly ExperienceEntry[]): ExperienceEntry[] {
  return [...entries].sort(
    (a, b) =>
      Number(a.endDate !== null) - Number(b.endDate !== null) ||
      compareDescending(a.startDate, b.startDate) ||
      compareDescending(a.endDate ?? '', b.endDate ?? ''),
  );
}

/** Education as stored: ongoing studies (no end year) first, then the most recent start, then end. */
export function sortEducation(entries: readonly EducationEntry[]): EducationEntry[] {
  return [...entries].sort(
    (a, b) =>
      Number(a.endYear !== null) - Number(b.endYear !== null) ||
      b.startYear - a.startYear ||
      (b.endYear ?? 0) - (a.endYear ?? 0),
  );
}

function compareDescending(a: string, b: string): number {
  return a < b ? 1 : a > b ? -1 : 0;
}

/**
 * PATCH semantics: every field present in `update` is written, every absent one is left alone.
 * The name (users) and the profile fields (profiles) change in one transaction: both or neither.
 * Returns the updated profile, or undefined if the account no longer exists.
 */
export async function updateOwnProfile(
  userId: string,
  update: ProfileUpdate,
): Promise<OwnProfile | undefined> {
  const { name, experience, education, ...rest } = update;
  const fields: repo.ProfileFields = {
    ...rest,
    ...(experience !== undefined && { experience: sortExperience(experience) }),
    ...(education !== undefined && { education: sortEducation(education) }),
  };

  return db.transaction(async (tx) => {
    if (!(await repo.lockUser(tx, userId))) return undefined;
    if (name !== undefined) await repo.updateName(tx, userId, name);
    if (Object.keys(fields).length > 0) await repo.upsertProfile(tx, userId, fields);

    const row = await repo.findProfileByUserId(tx, userId);
    return row && toOwnProfile(row);
  });
}

/**
 * Replaces the caller's skills with `wanted`, in order, in one transaction: missing vocabulary
 * entries are created, then the user's list is rewritten. Returns the skills as stored (an
 * existing display name wins over what was typed), or undefined if the account no longer exists.
 */
export async function replaceOwnSkills(
  userId: string,
  wanted: readonly Skill[],
): Promise<{ skills: Skill[]; created: number } | undefined> {
  return db.transaction(async (tx) => {
    if (!(await repo.lockUser(tx, userId))) return undefined;

    const { rows, created } = await skillsRepository.ensureSkills(tx, wanted);
    const bySlug = new Map(rows.map((row) => [row.slug, row]));
    const ordered = wanted.map(({ slug }) => {
      const row = bySlug.get(slug);
      if (!row) throw new Error(`Skill ${slug} was neither found nor created`);
      return row;
    });

    await repo.replaceUserSkills(
      tx,
      userId,
      ordered.map((row) => row.id),
    );
    return { skills: ordered.map(({ name, slug }) => ({ name, slug })), created };
  });
}
