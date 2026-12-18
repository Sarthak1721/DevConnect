import { apiErrorSchema, apiSuccessSchema, githubStatusSchema } from '@devconnect/shared';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { db } from '../../src/db/client';
import { githubAccounts, githubRepositories } from '../../src/db/schema';
import { resetDatabase, resetRedis } from '../helpers/db';
import { accessTokenFor, createUser } from '../helpers/factories';

const app = createApp();
const statusResponse = apiSuccessSchema(githubStatusSchema);

beforeEach(async () => {
  await Promise.all([resetDatabase(), resetRedis()]);
});

/** A linked account with repositories 1…count (ids offset by `base`), written straight to the database. */
async function linkDirectly(userId: string, githubUserId: number, count: number, base = 0) {
  await db.insert(githubAccounts).values({
    userId,
    githubUserId,
    login: `gh-${githubUserId}`,
    syncStatus: 'ok',
    lastSyncedAt: new Date('2026-12-18T09:30:00.000Z'),
  });
  if (count === 0) return;
  await db.insert(githubRepositories).values(
    Array.from({ length: count }, (_, i) => ({
      userId,
      githubRepoId: base + i + 1,
      name: `repo-${base + i + 1}`,
      htmlUrl: `https://github.com/gh-${githubUserId}/repo-${base + i + 1}`,
      pushedAt: new Date(Date.UTC(2026, 0, i + 1, 23, 30)),
    })),
  );
}

async function as(userId: string) {
  return `Bearer ${await accessTokenFor(userId)}`;
}

async function featuredIds(userId: string) {
  const rows = await db
    .select({ id: githubRepositories.githubRepoId, pinned: githubRepositories.isPinned })
    .from(githubRepositories)
    .where(eq(githubRepositories.userId, userId));
  return rows
    .filter((row) => row.pinned)
    .map((row) => row.id)
    .sort((a, b) => a - b);
}

describe('GET /api/v1/users/me/github', () => {
  it('says "not linked", and that linking is available here', async () => {
    const ada = await createUser();
    const response = await request(app)
      .get('/api/v1/users/me/github')
      .set('Authorization', await as(ada.id));

    expect(response.status).toBe(200);
    expect(statusResponse.parse(response.body).data).toEqual({
      linkingAvailable: true,
      account: null,
    });
  });

  it('returns the account and the whole snapshot, most recently pushed first, days in UTC', async () => {
    const ada = await createUser();
    await linkDirectly(ada.id, 7, 3);

    const response = await request(app)
      .get('/api/v1/users/me/github')
      .set('Authorization', await as(ada.id));

    const { account } = statusResponse.parse(response.body).data;
    expect(account).toMatchObject({
      login: 'gh-7',
      profileUrl: 'https://github.com/gh-7',
      syncStatus: 'ok',
      lastSyncedAt: '2026-12-18T09:30:00.000Z',
      lastSyncError: null,
    });
    expect(account?.repositories.map((repo) => repo.id)).toEqual([3, 2, 1]);
    // Pushed 23:30 UTC on 3 January: the day stays the 3rd, whatever the server's time zone.
    expect(account?.repositories[0]).toEqual({
      id: 3,
      name: 'repo-3',
      description: null,
      htmlUrl: 'https://github.com/gh-7/repo-3',
      language: null,
      stars: 0,
      forks: 0,
      isFork: false,
      isArchived: false,
      isFeatured: false,
      pushedOn: '2026-01-03',
    });
  });

  it('requires an access token', async () => {
    expect((await request(app).get('/api/v1/users/me/github')).status).toBe(401);
  });
});

describe('PUT /api/v1/users/me/github/featured', () => {
  async function feature(userId: string, repoIds: unknown) {
    return request(app)
      .put('/api/v1/users/me/github/featured')
      .set('Authorization', await as(userId))
      .send({ repoIds });
  }

  it('replaces the featured set with up to 6 of your repositories', async () => {
    const ada = await createUser();
    await linkDirectly(ada.id, 7, 8);

    const first = await feature(ada.id, [1, 2, 3, 4, 5, 6]);
    expect(first.status).toBe(200);
    expect(await featuredIds(ada.id)).toEqual([1, 2, 3, 4, 5, 6]);
    const status = statusResponse.parse(first.body).data;
    expect(status.account?.repositories.filter((repo) => repo.isFeatured)).toHaveLength(6);

    expect((await feature(ada.id, [8])).status).toBe(200);
    expect(await featuredIds(ada.id)).toEqual([8]);

    expect((await feature(ada.id, [])).status).toBe(200);
    expect(await featuredIds(ada.id)).toEqual([]);
  });

  it('refuses a seventh repository and duplicates', async () => {
    const ada = await createUser();
    await linkDirectly(ada.id, 7, 8);

    for (const ids of [
      [1, 2, 3, 4, 5, 6, 7],
      [1, 1],
    ]) {
      const response = await feature(ada.id, ids);
      expect(response.status).toBe(400);
      expect(apiErrorSchema.parse(response.body).error.code).toBe('VALIDATION_ERROR');
    }
    expect(await featuredIds(ada.id)).toEqual([]);
  });

  it("refuses someone else's repository, and changes nothing", async () => {
    const ada = await createUser();
    const linus = await createUser();
    await linkDirectly(ada.id, 7, 3);
    await linkDirectly(linus.id, 8, 3, 100);
    expect((await feature(ada.id, [1])).status).toBe(200);

    const response = await feature(ada.id, [2, 101]);

    expect(response.status).toBe(400);
    expect(apiErrorSchema.parse(response.body).error.details).toEqual([
      {
        path: 'repoIds',
        message: "One or more repositories aren't in your GitHub list. Refresh and try again.",
      },
    ]);
    expect(await featuredIds(ada.id)).toEqual([1]);
    expect(await featuredIds(linus.id)).toEqual([]);
  });

  it('answers 404 when no account is linked', async () => {
    const ada = await createUser();
    expect((await feature(ada.id, [])).status).toBe(404);
  });
});

describe('DELETE /api/v1/users/me/github', () => {
  it('unlinks, and the cascade removes the snapshot; repeating it is fine', async () => {
    const ada = await createUser();
    const linus = await createUser();
    await linkDirectly(ada.id, 7, 3);
    await linkDirectly(linus.id, 8, 2, 100);

    const response = await request(app)
      .delete('/api/v1/users/me/github')
      .set('Authorization', await as(ada.id));

    expect(response.status).toBe(204);
    const ownRepos = await db
      .select()
      .from(githubRepositories)
      .where(eq(githubRepositories.userId, ada.id));
    expect(ownRepos).toEqual([]);
    expect(await db.select().from(githubAccounts).where(eq(githubAccounts.userId, ada.id))).toEqual(
      [],
    );
    // Someone else's link is untouched.
    expect(await db.select().from(githubRepositories)).toHaveLength(2);

    const again = await request(app)
      .delete('/api/v1/users/me/github')
      .set('Authorization', await as(ada.id));
    expect(again.status).toBe(204);
  });
});
