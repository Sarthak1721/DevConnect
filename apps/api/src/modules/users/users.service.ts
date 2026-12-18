import type { PublicProfile } from '@devconnect/shared';
import { db } from '../../db/client';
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
  };
}

/** Anyone's profile, by (lower-case) username. */
export async function getPublicProfile(username: string): Promise<PublicProfile | undefined> {
  const row = await repo.findProfileByUsername(username);
  return row && toPublicProfile(row);
}

/** The caller's own profile, for the editor. Undefined if the account no longer exists. */
export async function getOwnProfile(userId: string): Promise<PublicProfile | undefined> {
  const row = await repo.findProfileByUserId(db, userId);
  return row && toPublicProfile(row);
}
