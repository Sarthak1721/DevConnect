import { describe, expect, it } from 'vitest';
import {
  githubFeaturedUpdateSchema,
  isGithubLinkOutcome,
  MAX_FEATURED_REPOS,
  publicGithubSchema,
} from './github';

describe('githubFeaturedUpdateSchema', () => {
  it(`accepts up to ${MAX_FEATURED_REPOS} distinct repository ids, or none`, () => {
    expect(githubFeaturedUpdateSchema.parse({ repoIds: [] })).toEqual({ repoIds: [] });
    expect(githubFeaturedUpdateSchema.parse({ repoIds: [1, 2, 3, 4, 5, 6] }).repoIds).toHaveLength(
      6,
    );
  });

  it('refuses a seventh repository, duplicates, and ids that are not positive integers', () => {
    expect(githubFeaturedUpdateSchema.safeParse({ repoIds: [1, 2, 3, 4, 5, 6, 7] }).success).toBe(
      false,
    );
    expect(githubFeaturedUpdateSchema.safeParse({ repoIds: [1, 1] }).success).toBe(false);
    for (const bad of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 2, '1']) {
      expect(githubFeaturedUpdateSchema.safeParse({ repoIds: [bad] }).success).toBe(false);
    }
  });

  it('refuses unknown keys', () => {
    expect(githubFeaturedUpdateSchema.safeParse({ repoIds: [], extra: true }).success).toBe(false);
  });
});

describe('isGithubLinkOutcome', () => {
  it('accepts only the fixed code words', () => {
    expect(isGithubLinkOutcome('linked')).toBe(true);
    expect(isGithubLinkOutcome('taken')).toBe(true);
    expect(isGithubLinkOutcome('https://evil.example')).toBe(false);
    expect(isGithubLinkOutcome(null)).toBe(false);
  });
});

describe('publicGithubSchema', () => {
  it(`refuses more than ${MAX_FEATURED_REPOS} repositories`, () => {
    const repository = {
      name: 'r',
      description: null,
      htmlUrl: 'https://github.com/a/r',
      language: null,
      stars: 0,
      forks: 0,
      pushedOn: null,
    };
    const github = { login: 'a', profileUrl: 'https://github.com/a', lastSyncedAt: null };
    expect(
      publicGithubSchema.safeParse({ ...github, repositories: Array(6).fill(repository) }).success,
    ).toBe(true);
    expect(
      publicGithubSchema.safeParse({ ...github, repositories: Array(7).fill(repository) }).success,
    ).toBe(false);
  });
});
