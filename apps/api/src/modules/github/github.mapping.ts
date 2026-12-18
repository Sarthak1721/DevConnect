import {
  GITHUB_REPO_DESCRIPTION_MAX_LENGTH,
  GITHUB_REPO_LANGUAGE_MAX_LENGTH,
  GITHUB_REPO_NAME_MAX_LENGTH,
} from '@devconnect/shared';
import { z } from 'zod';

/**
 * GitHub's responses are untrusted input: they come over the network, from a service we don't
 * control, and end up on public pages. Everything is parsed with Zod, only the fields we store are
 * kept, texts are cleaned and capped, and links must point to https://github.com/.
 */

/** GitHub logins: letters, digits and hyphens, at most 39 characters (also our CHECK). */
const GITHUB_LOGIN = /^[A-Za-z0-9-]{1,39}$/;

/** The largest value an integer column (int4) holds; counts above it are clamped. */
const INT4_MAX = 2_147_483_647;

/** ETags we keep for conditional requests; longer ones (never seen from GitHub) aren't stored. */
export const ETAG_MAX_LENGTH = 200;

const githubIdSchema = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);

// ---------------------------------------------------------------------------------------------
// Texts
// ---------------------------------------------------------------------------------------------

/**
 * Cuts `text` to at most `max` code points. With an ellipsis, a cut text ends in "…" and the "…"
 * counts towards `max`.
 *
 * Code points, not UTF-16 units: `"…😀…".slice()` can cut an emoji in half and leave a lone
 * surrogate, which Postgres can't store in jsonb and JSON.stringify writes as "\ud83d". Array.from
 * splits a string into code points, so a cut always falls between whole characters. Lengths then
 * agree with Postgres's char_length, which the CHECKs use.
 */
export function truncateCodePoints(text: string, max: number, ellipsis = false): string {
  const codePoints = Array.from(text);
  if (codePoints.length <= max) return text;
  return ellipsis ? `${codePoints.slice(0, max - 1).join('')}…` : codePoints.slice(0, max).join('');
}

/**
 * One line of display text: lone surrogates replaced (U+FFFD), control characters (line breaks,
 * tabs, NUL, escape sequences) turned into spaces, runs of whitespace collapsed, ends trimmed.
 * Null when nothing is left.
 */
export function cleanText(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const cleaned = value
    .toWellFormed()
    .replace(/\p{Cc}/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  return cleaned === '' ? null : cleaned;
}

// ---------------------------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------------------------

const githubUserSchema = z.object({
  id: githubIdSchema,
  login: z.string().regex(GITHUB_LOGIN),
  avatar_url: z.string().nullish(),
});

export type GithubUser = {
  githubUserId: number;
  login: string;
  /** Stored for Phase 10 (avatars); only an https:// URL is kept. */
  avatarUrl: string | null;
};

/** A user from GET /user or GET /user/{id}, or null if the body isn't one. */
export function mapUser(body: unknown): GithubUser | null {
  const parsed = githubUserSchema.safeParse(body);
  if (!parsed.success) return null;
  const { id, login, avatar_url: avatarUrl } = parsed.data;
  return { githubUserId: id, login, avatarUrl: isHttpsUrl(avatarUrl) ? avatarUrl : null };
}

function isHttpsUrl(value: string | null | undefined): value is string {
  return typeof value === 'string' && value.length <= 2048 && value.startsWith('https://');
}

// ---------------------------------------------------------------------------------------------
// Repositories
// ---------------------------------------------------------------------------------------------

const githubRepoSchema = z.object({
  id: githubIdSchema,
  name: z.string(),
  description: z.string().nullish(),
  html_url: z.string(),
  language: z.string().nullish(),
  stargazers_count: z.number().nullish(),
  forks_count: z.number().nullish(),
  fork: z.boolean().nullish(),
  archived: z.boolean().nullish(),
  private: z.boolean().nullish(),
  pushed_at: z.string().nullish(),
  owner: z.object({ id: githubIdSchema }),
});

/** A repository as the snapshot stores it. */
export type SnapshotRepository = {
  githubRepoId: number;
  name: string;
  description: string | null;
  htmlUrl: string;
  language: string | null;
  stargazersCount: number;
  forksCount: number;
  isFork: boolean;
  isArchived: boolean;
  pushedAt: Date | null;
};

export type MappedRepositories = {
  repositories: SnapshotRepository[];
  /**
   * True when a repository belongs to someone else. /users/{login}/repos answers by login, and a
   * login can change hands: after a rename, someone else may claim the old one. The sync then
   * looks the account up by its numeric id instead of showing a stranger's repositories.
   */
  foreignOwner: boolean;
};

/**
 * The body of GET /users/{login}/repos, mapped for the snapshot, or null if it isn't a list.
 * Single entries that don't parse, are private (never expected from this endpoint), or link
 * somewhere other than https://github.com/ are dropped; one odd entry doesn't fail the sync.
 */
export function mapRepositories(body: unknown, githubUserId: number): MappedRepositories | null {
  if (!Array.isArray(body)) return null;

  const repositories: SnapshotRepository[] = [];
  let foreignOwner = false;
  for (const entry of body) {
    const parsed = githubRepoSchema.safeParse(entry);
    if (!parsed.success) continue;
    const repo = parsed.data;
    if (repo.owner.id !== githubUserId) {
      foreignOwner = true;
      continue;
    }
    const mapped = mapRepository(repo);
    if (mapped) repositories.push(mapped);
  }
  return { repositories, foreignOwner };
}

function mapRepository(repo: z.infer<typeof githubRepoSchema>): SnapshotRepository | null {
  if (repo.private === true) return null;
  const name = cleanText(repo.name);
  if (name === null || !isGithubPageUrl(repo.html_url)) return null;

  const description = cleanText(repo.description);
  const language = cleanText(repo.language);
  return {
    githubRepoId: repo.id,
    name: truncateCodePoints(name, GITHUB_REPO_NAME_MAX_LENGTH),
    description:
      description === null
        ? null
        : truncateCodePoints(description, GITHUB_REPO_DESCRIPTION_MAX_LENGTH, true),
    htmlUrl: repo.html_url,
    language:
      language === null ? null : truncateCodePoints(language, GITHUB_REPO_LANGUAGE_MAX_LENGTH),
    stargazersCount: toCount(repo.stargazers_count),
    forksCount: toCount(repo.forks_count),
    isFork: repo.fork === true,
    isArchived: repo.archived === true,
    pushedAt: toDate(repo.pushed_at),
  };
}

/**
 * A page on github.com over https, and nothing else: the link is rendered on public profiles, so a
 * `javascript:` URL or another host must never get through. The database's CHECK repeats the
 * prefix rule.
 */
function isGithubPageUrl(value: string): boolean {
  if (value.length > 2048 || !value.startsWith('https://github.com/') || !URL.canParse(value)) {
    return false;
  }
  const url = new URL(value);
  return url.protocol === 'https:' && url.host === 'github.com' && url.username === '';
}

/** A non-negative whole number that fits the int4 column; anything else counts as 0. */
function toCount(value: number | null | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 0;
  return Math.min(Math.floor(value), INT4_MAX);
}

function toDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** The ETag to keep for the next conditional request, if it is a sane value. */
export function usableEtag(value: string | null): string | null {
  if (value === null || value.length === 0 || value.length > ETAG_MAX_LENGTH) return null;
  // Visible ASCII only: it goes back out in an If-None-Match header.
  return /^[\x21-\x7e]+$/.test(value) ? value : null;
}
