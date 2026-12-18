import { githubLinkStartSchema, type GithubStatus, githubStatusSchema } from '@devconnect/shared';
import { apiFetch } from './api-client';

/**
 * The editor's calls to the GitHub endpoints. Every answer that changes something returns the
 * whole status, which goes straight into the query cache (queryKeys.github in profile-api.ts).
 */

export function fetchGithubStatus(signal?: AbortSignal): Promise<GithubStatus> {
  return apiFetch('/users/me/github', { auth: true, schema: githubStatusSchema, signal });
}

/** Starts a link: the API answers with GitHub's authorize address (and sets the binding cookie). */
export async function startGithubLink(): Promise<string> {
  const { authorizeUrl } = await apiFetch('/github/link', {
    method: 'POST',
    auth: true,
    schema: githubLinkStartSchema,
  });
  return authorizeUrl;
}

export function refreshGithub(): Promise<GithubStatus> {
  return apiFetch('/users/me/github/sync', {
    method: 'POST',
    auth: true,
    schema: githubStatusSchema,
  });
}

/** PUT: the complete set of featured repository ids (GitHub's ids) replaces the stored one. */
export function saveFeaturedRepos(repoIds: readonly number[]): Promise<GithubStatus> {
  return apiFetch('/users/me/github/featured', {
    method: 'PUT',
    body: { repoIds },
    auth: true,
    schema: githubStatusSchema,
  });
}

export function unlinkGithub(): Promise<void> {
  return apiFetch('/users/me/github', { method: 'DELETE', auth: true });
}
