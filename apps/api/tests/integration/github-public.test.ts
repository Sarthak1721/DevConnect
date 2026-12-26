import { apiSuccessSchema, publicProfileSchema } from '@devconnect/shared';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createApp } from '../../src/app';
import { db } from '../../src/db/client';
import { githubAccounts, githubRepositories } from '../../src/db/schema';
import { resetDatabase } from '../helpers/db';
import { createUser } from '../helpers/factories';

const app = createApp();
const profileResponse = apiSuccessSchema(publicProfileSchema);

beforeEach(resetDatabase);

type Repo = Partial<typeof githubRepositories.$inferInsert> & { githubRepoId: number };

async function adaWithRepos(repos: Repo[]) {
  const ada = await createUser({ username: 'ada' });
  await db.insert(githubAccounts).values({
    userId: ada.id,
    githubUserId: 7,
    login: 'ada-gh',
    syncStatus: 'ok',
    lastSyncedAt: new Date('2026-12-18T09:30:00.123Z'),
  });
  if (repos.length > 0) {
    await db.insert(githubRepositories).values(
      repos.map((repo) => ({
        userId: ada.id,
        name: `r${repo.githubRepoId}`,
        htmlUrl: `https://github.com/ada-gh/r${repo.githubRepoId}`,
        ...repo,
      })),
    );
  }
  return ada;
}

async function publicGithub() {
  const response = await request(app).get('/api/v1/users/ada');
  expect(response.status).toBe(200);
  return {
    body: response.body as unknown,
    github: profileResponse.parse(response.body).data.github,
  };
}

describe('the GitHub section of GET /api/v1/users/:username', () => {
  it('is null when no account is linked', async () => {
    await createUser({ username: 'ada' });
    expect((await publicGithub()).github).toBeNull();
  });

  it('contains exactly the public keys, nothing more', async () => {
    await adaWithRepos([
      {
        githubRepoId: 1,
        description: 'An engine',
        language: 'Rust',
        stargazersCount: 3,
        forksCount: 1,
        pushedAt: new Date('2026-12-01T23:30:00Z'),
        isPinned: true,
      },
    ]);

    const { body, github } = await publicGithub();

    // Read the raw JSON: a schema would strip unknown keys and hide a leak.
    const raw = z
      .object({ data: z.object({ github: z.record(z.string(), z.unknown()) }) })
      .parse(body).data.github;
    expect(Object.keys(raw).sort()).toEqual([
      'lastSyncedAt',
      'login',
      'profileUrl',
      'repositories',
    ]);
    const [repo] = z.array(z.record(z.string(), z.unknown())).parse(raw.repositories);
    expect(Object.keys(repo ?? {}).sort()).toEqual(
      ['description', 'forks', 'htmlUrl', 'language', 'name', 'pushedOn', 'stars'].sort(),
    );
    expect(github).toEqual({
      login: 'ada-gh',
      profileUrl: 'https://github.com/ada-gh',
      lastSyncedAt: '2026-12-18T09:30:00.123Z',
      repositories: [
        {
          name: 'r1',
          description: 'An engine',
          htmlUrl: 'https://github.com/ada-gh/r1',
          language: 'Rust',
          stars: 3,
          forks: 1,
          // 23:30 UTC on 1 December: the day stays the 1st.
          pushedOn: '2026-12-01',
        },
      ],
    });
  });

  it('shows featured first, then non-fork, non-archived by stars, then by last push; at most 6', async () => {
    const day = (d: number) => new Date(Date.UTC(2026, 10, d));
    await adaWithRepos([
      { githubRepoId: 1, stargazersCount: 100, isFork: true }, // fork, not featured: hidden
      { githubRepoId: 2, stargazersCount: 90, isArchived: true }, // archived, not featured: hidden
      { githubRepoId: 3, stargazersCount: 0, isFork: true, isPinned: true }, // featured fork: shown, first group
      { githubRepoId: 4, stargazersCount: 1, isPinned: true }, // featured
      { githubRepoId: 5, stargazersCount: 50 },
      { githubRepoId: 6, stargazersCount: 10, pushedAt: day(1) },
      { githubRepoId: 7, stargazersCount: 10, pushedAt: day(20) }, // same stars, newer push: before 6
      { githubRepoId: 8, stargazersCount: 10, pushedAt: null }, // no push date: after both
      { githubRepoId: 9, stargazersCount: 5 }, // seventh candidate: cut
    ]);

    const { github } = await publicGithub();

    expect(github?.repositories.map((repo) => repo.name)).toEqual([
      'r4',
      'r3',
      'r5',
      'r7',
      'r6',
      'r8',
    ]);
  });

  it('leaves out the one with the oldest push when seven have the same stars', async () => {
    // r1 has the oldest push and the smallest id: chosen by id alone, it would be in.
    await adaWithRepos(
      [1, 2, 3, 4, 5, 6, 7].map((id) => ({
        githubRepoId: id,
        stargazersCount: 3,
        pushedAt: new Date(Date.UTC(2026, 10, id)),
      })),
    );
    const { github } = await publicGithub();
    expect(github?.repositories.map((repo) => repo.name)).toEqual([
      'r7',
      'r6',
      'r5',
      'r4',
      'r3',
      'r2',
    ]);
  });

  it('breaks complete ties by GitHub id, so the order never flickers', async () => {
    await adaWithRepos([{ githubRepoId: 30 }, { githubRepoId: 10 }, { githubRepoId: 20 }]);
    const { github } = await publicGithub();
    expect(github?.repositories.map((repo) => repo.name)).toEqual(['r10', 'r20', 'r30']);
  });

  it('shows a linked account with no repositories yet', async () => {
    await adaWithRepos([]);
    expect((await publicGithub()).github).toMatchObject({ login: 'ada-gh', repositories: [] });
  });
});
