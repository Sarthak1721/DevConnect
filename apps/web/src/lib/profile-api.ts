import {
  type ProfileUpdateInput,
  type PublicProfile,
  publicProfileSchema,
  type Skill,
  skillListSchema,
} from '@devconnect/shared';
import { apiFetch } from './api-client';

/**
 * The editor's calls to the profile and skills endpoints, and their TanStack Query keys. Private
 * keys start with ['me', userId]: one person's cached data can never answer another's query.
 */
export const queryKeys = {
  ownProfile: (userId: string) => ['me', userId, 'profile'] as const,
  github: (userId: string) => ['me', userId, 'github'] as const,
  skillSearch: (query: string) => ['skills', 'search', query] as const,
};

export function fetchOwnProfile(signal?: AbortSignal): Promise<PublicProfile> {
  return apiFetch('/users/me/profile', { auth: true, schema: publicProfileSchema, signal });
}

/** PATCH: only the fields given change. Returns the whole updated profile. */
export function updateOwnProfile(update: ProfileUpdateInput): Promise<PublicProfile> {
  return apiFetch('/users/me/profile', {
    method: 'PATCH',
    body: update,
    auth: true,
    schema: publicProfileSchema,
  });
}

/** PUT: the complete, ordered list replaces the stored one. Returns the skills as stored. */
export async function replaceOwnSkills(names: readonly string[]): Promise<Skill[]> {
  const { skills } = await apiFetch('/users/me/skills', {
    method: 'PUT',
    body: { skills: names },
    auth: true,
    schema: skillListSchema,
  });
  return skills;
}

/** Autocomplete over the skills vocabulary (public). */
export async function searchSkills(query: string, signal?: AbortSignal): Promise<Skill[]> {
  const { skills } = await apiFetch(`/skills?query=${encodeURIComponent(query)}`, {
    schema: skillListSchema,
    signal,
  });
  return skills;
}
