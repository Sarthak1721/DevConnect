import { z } from 'zod';

/**
 * The GitHub integration (Phase 5): the editor's requests and the API's responses, shared by the
 * API (the rule that holds) and the web app (forms and parsing). See docs/auth.md for the link
 * flow and docs/database.md for the snapshot.
 */

/** At most this many repositories can be featured, and the public profile shows at most this many. */
export const MAX_FEATURED_REPOS = 6;

/**
 * Caps for the texts copied from GitHub, counted in code points like every other text here.
 * GitHub limits repository names to 100 characters; descriptions and language names are cut to
 * these lengths (a description's cut ends in "…", which counts towards the 300). The database
 * repeats them as CHECKs (migration 0005).
 */
export const GITHUB_REPO_NAME_MAX_LENGTH = 100;
export const GITHUB_REPO_DESCRIPTION_MAX_LENGTH = 300;
export const GITHUB_REPO_LANGUAGE_MAX_LENGTH = 50;

/**
 * The code word the OAuth callback appends to /settings/profile?github=…: a fixed set, so the
 * redirect can never carry details or an arbitrary value.
 */
export const GITHUB_LINK_OUTCOMES = ['linked', 'cancelled', 'expired', 'taken', 'error'] as const;
export type GithubLinkOutcome = (typeof GITHUB_LINK_OUTCOMES)[number];

export function isGithubLinkOutcome(value: unknown): value is GithubLinkOutcome {
  return typeof value === 'string' && (GITHUB_LINK_OUTCOMES as readonly string[]).includes(value);
}

// ---------------------------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------------------------

/** A GitHub repository id: GitHub's numeric id, a positive integer that fits a Postgres bigint. */
const githubRepoIdSchema = z
  .number({ error: 'Use repository ids from your GitHub list.' })
  .int({ error: 'Use repository ids from your GitHub list.' })
  .positive({ error: 'Use repository ids from your GitHub list.' })
  .max(Number.MAX_SAFE_INTEGER, { error: 'Use repository ids from your GitHub list.' });

/** Body of PUT /users/me/github/featured: the complete set of featured repositories. */
export const githubFeaturedUpdateSchema = z.strictObject({
  repoIds: z
    .array(githubRepoIdSchema)
    .max(MAX_FEATURED_REPOS, { error: `Feature at most ${MAX_FEATURED_REPOS} repositories.` })
    .refine((ids) => new Set(ids).size === ids.length, {
      error: 'Each repository can be featured once.',
    }),
});

export type GithubFeaturedUpdate = z.output<typeof githubFeaturedUpdateSchema>;

// ---------------------------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------------------------

/** Body of POST /github/link: where the browser goes next. */
export const githubLinkStartSchema = z.object({ authorizeUrl: z.string() });

export type GithubLinkStart = z.infer<typeof githubLinkStartSchema>;

/** One repository of the owner's snapshot, as the editor sees it. */
export const githubOwnRepositorySchema = z.object({
  /** GitHub's repository id: what PUT /users/me/github/featured takes. */
  id: z.number(),
  name: z.string(),
  description: z.string().nullable(),
  htmlUrl: z.string(),
  language: z.string().nullable(),
  stars: z.number(),
  forks: z.number(),
  isFork: z.boolean(),
  isArchived: z.boolean(),
  isFeatured: z.boolean(),
  /** Day of the last push, 'YYYY-MM-DD' (UTC), or null if GitHub gave none. */
  pushedOn: z.string().nullable(),
});

export type GithubOwnRepository = z.infer<typeof githubOwnRepositorySchema>;

/** Body of GET /users/me/github (and of sync and featured): the owner's link status. */
export const githubStatusSchema = z.object({
  /** False when the API has no OAuth App configured: linking and refreshing are unavailable. */
  linkingAvailable: z.boolean(),
  account: z
    .object({
      login: z.string(),
      profileUrl: z.string(),
      syncStatus: z.enum(['pending', 'ok', 'error']),
      /** ISO 8601 (UTC), or null before the first successful sync. */
      lastSyncedAt: z.string().nullable(),
      /** Our own short message about the last failed sync, never GitHub's text. */
      lastSyncError: z.string().nullable(),
      /** Most recently pushed first. */
      repositories: z.array(githubOwnRepositorySchema),
    })
    .nullable(),
});

export type GithubStatus = z.infer<typeof githubStatusSchema>;

/** One repository on the public profile: public fields only. */
export const publicGithubRepositorySchema = z.object({
  name: z.string(),
  description: z.string().nullable(),
  htmlUrl: z.string(),
  language: z.string().nullable(),
  stars: z.number(),
  forks: z.number(),
  /** Day of the last push, 'YYYY-MM-DD' (UTC). */
  pushedOn: z.string().nullable(),
});

export type PublicGithubRepository = z.infer<typeof publicGithubRepositorySchema>;

/** The "Verified via GitHub" part of a public profile. */
export const publicGithubSchema = z.object({
  login: z.string(),
  profileUrl: z.string(),
  /** ISO 8601 (UTC), or null before the first successful sync. */
  lastSyncedAt: z.string().nullable(),
  /** Featured first, then by stars, then by last push; at most MAX_FEATURED_REPOS. */
  repositories: z.array(publicGithubRepositorySchema).max(MAX_FEATURED_REPOS),
});

export type PublicGithub = z.infer<typeof publicGithubSchema>;
