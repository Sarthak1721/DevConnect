import { apiErrorSchema, apiSuccessSchema, githubStatusSchema } from '@devconnect/shared';
import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app';
import { db } from '../../src/db/client';
import { githubAccounts, githubRepositories, users } from '../../src/db/schema';
import { redis } from '../../src/lib/redis';
import { resetDatabase, resetRedis } from '../helpers/db';
import { accessTokenFor, createUser } from '../helpers/factories';
import {
  FAKE_ERROR_BODY,
  FAKE_GITHUB_OTHER_ORIGIN,
  FakeGithub,
  type FakeRepo,
} from '../helpers/fake-github';
import { expectOutcome, linkGithub } from '../helpers/github';

const app = createApp();
const github = new FakeGithub();
const statusResponse = apiSuccessSchema(githubStatusSchema);

const ENGINE: FakeRepo = { id: 1001, name: 'engine', stargazers_count: 5, language: 'Rust' };
const LOOM: FakeRepo = { id: 1002, name: 'loom', stargazers_count: 2 };
const NOTES: FakeRepo = { id: 1003, name: 'notes' };

beforeAll(() => github.start());
afterAll(() => github.stop());
beforeEach(async () => {
  await Promise.all([resetDatabase(), resetRedis()]);
  github.reset();
  github.addUser({ id: 101, login: 'ada-gh' }, [ENGINE, LOOM, NOTES]);
});

/** A user whose GitHub account 101 is linked (with the first sync done). */
async function linkedUser() {
  const user = await createUser();
  expectOutcome(await linkGithub(app, github, user.id, 101), 'linked');
  github.requests.length = 0;
  return user;
}

async function sync(userId: string) {
  return request(app)
    .post('/api/v1/users/me/github/sync')
    .set('Authorization', `Bearer ${await accessTokenFor(userId)}`);
}

async function accountOf(userId: string) {
  const [account] = await db.select().from(githubAccounts).where(eq(githubAccounts.userId, userId));
  if (!account) throw new Error('expected a linked account');
  return account;
}

async function reposOf(userId: string) {
  return db
    .select()
    .from(githubRepositories)
    .where(eq(githubRepositories.userId, userId))
    .orderBy(githubRepositories.githubRepoId);
}

describe('the first sync, right after linking', () => {
  it('stores the snapshot and the ETag', async () => {
    const ada = await linkedUser();

    const repos = await reposOf(ada.id);
    expect(repos.map((repo) => repo.githubRepoId)).toEqual([1001, 1002, 1003]);
    expect(repos[0]).toMatchObject({
      name: 'engine',
      htmlUrl: 'https://github.com/ada-gh/engine',
      language: 'Rust',
      stargazersCount: 5,
      isPinned: false,
    });
    const account = await accountOf(ada.id);
    expect(account).toMatchObject({ syncStatus: 'ok', lastSyncError: null });
    expect(account.reposEtag).toMatch(/^W\/"/);
    expect(account.lastSyncedAt).toBeInstanceOf(Date);
  });

  it("doesn't undo the link when it fails", async () => {
    const ada = await createUser();
    // GET /user works; the repo list is redirected off GitHub, which the client refuses.
    github.redirects.set('/users/ada-gh/repos', `${FAKE_GITHUB_OTHER_ORIGIN}/elsewhere`);

    expectOutcome(await linkGithub(app, github, ada.id, 101), 'linked');
    expect(await accountOf(ada.id)).toMatchObject({
      syncStatus: 'error',
      lastSyncError: "GitHub couldn't be reached. Try again later.",
    });
  });
});

describe('POST /api/v1/users/me/github/sync', () => {
  it('records a 304 without touching the snapshot', async () => {
    const ada = await linkedUser();
    const before = await accountOf(ada.id);
    const reposBefore = await reposOf(ada.id);

    const response = await sync(ada.id);

    expect(response.status).toBe(200);
    const [listing] = github.requestsTo('GET', '/users/ada-gh/repos');
    expect(listing?.headers['if-none-match']).toBe(before.reposEtag);
    const after = await accountOf(ada.id);
    expect(after.lastSyncedAt?.getTime()).toBeGreaterThan(before.lastSyncedAt?.getTime() ?? 0);
    expect(after.reposEtag).toBe(before.reposEtag);
    expect(await reposOf(ada.id)).toEqual(reposBefore);
  });

  it('on a 200: upserts, deletes what disappeared, and keeps the featured choice', async () => {
    const ada = await linkedUser();
    await db
      .update(githubRepositories)
      .set({ isPinned: true })
      .where(and(eq(githubRepositories.userId, ada.id), eq(githubRepositories.githubRepoId, 1001)));
    github.repos.set(101, [
      { ...ENGINE, stargazers_count: 50, description: 'Now with docs' },
      NOTES,
      { id: 1004, name: 'telescope' },
    ]);

    const response = await sync(ada.id);

    expect(response.status).toBe(200);
    const repos = await reposOf(ada.id);
    expect(repos.map((repo) => repo.githubRepoId)).toEqual([1001, 1003, 1004]);
    expect(repos[0]).toMatchObject({
      stargazersCount: 50,
      description: 'Now with docs',
      isPinned: true,
    });
    const status = statusResponse.parse(response.body).data;
    expect(status.account?.repositories.find((repo) => repo.id === 1001)?.isFeatured).toBe(true);
  });

  it('follows a GitHub rename (the stored login 404s)', async () => {
    const ada = await linkedUser();
    github.rename(101, 'ada-renamed');

    expect((await sync(ada.id)).status).toBe(200);

    const account = await accountOf(ada.id);
    expect(account).toMatchObject({ login: 'ada-renamed', syncStatus: 'ok' });
    expect(github.requestsTo('GET', '/user/101')).toHaveLength(1);
    expect((await reposOf(ada.id)).map((repo) => repo.htmlUrl)).toContain(
      'https://github.com/ada-renamed/engine',
    );
  });

  it("never shows a stranger's repositories when someone else took the old login", async () => {
    const ada = await linkedUser();
    github.rename(101, 'ada-renamed');
    github.addUser({ id: 303, login: 'ada-gh' }, [{ id: 3001, name: 'not-adas' }]);

    expect((await sync(ada.id)).status).toBe(200);

    expect((await accountOf(ada.id)).login).toBe('ada-renamed');
    expect((await reposOf(ada.id)).map((repo) => repo.githubRepoId)).toEqual([1001, 1002, 1003]);
  });

  it('reports an account deleted at GitHub, keeping the snapshot', async () => {
    const ada = await linkedUser();
    github.users.delete(101);

    const response = await sync(ada.id);

    expect(response.status).toBe(200);
    expect(statusResponse.parse(response.body).data.account).toMatchObject({
      syncStatus: 'error',
      lastSyncError: 'This GitHub account no longer exists. Unlink it, or link another account.',
    });
    expect(await reposOf(ada.id)).toHaveLength(3);
  });

  it('runs one sync at a time: the second answers 409 SYNC_IN_PROGRESS', async () => {
    const ada = await linkedUser();
    github.reposDelayMs = 300;

    const responses = await Promise.all([sync(ada.id), sync(ada.id)]);

    const statuses = responses.map((response) => response.status).sort();
    expect(statuses).toEqual([200, 409]);
    const busy = responses.find((response) => response.status === 409);
    expect(apiErrorSchema.parse(busy?.body).error.code).toBe('SYNC_IN_PROGRESS');
    expect(github.requestsTo('GET', '/users/ada-gh/repos')).toHaveLength(1);
  });

  it("answers 502 on a GitHub server error, storing our message, not GitHub's body", async () => {
    const ada = await linkedUser();
    github.apiMode = 'server_error';

    const response = await sync(ada.id);

    expect(response.status).toBe(502);
    expect(apiErrorSchema.parse(response.body).error.code).toBe('UPSTREAM_ERROR');
    expect(JSON.stringify(response.body)).not.toContain('do-not-copy-this');
    const account = await accountOf(ada.id);
    expect(account).toMatchObject({
      syncStatus: 'error',
      lastSyncError: "GitHub couldn't be reached. Try again later.",
    });
    expect(account.lastSyncError).not.toContain(FAKE_ERROR_BODY);
    expect(await reposOf(ada.id)).toHaveLength(3);
  });

  it('answers 503 with Retry-After when GitHub rate-limits us', async () => {
    const ada = await linkedUser();
    github.apiMode = 'rate_limited';

    const primary = await sync(ada.id);
    expect(primary.status).toBe(503);
    expect(Number(primary.headers['retry-after'])).toBeGreaterThan(100);
    expect((await accountOf(ada.id)).lastSyncError).toBe(
      "GitHub's rate limit was reached. Try again later.",
    );

    github.apiMode = 'secondary_rate_limited';
    const secondary = await sync(ada.id);
    expect(secondary.status).toBe(503);
    expect(secondary.headers['retry-after']).toBe('30');
  });

  it('calls GitHub with the required headers and the app credentials', async () => {
    const ada = await linkedUser();
    await sync(ada.id);

    const [listing] = github.requestsTo('GET', '/users/ada-gh/repos');
    expect(listing?.headers['user-agent']).toBe('DevConnect');
    expect(listing?.headers.accept).toBe('application/vnd.github+json');
    expect(listing?.headers['x-github-api-version']).toBe('2026-03-10');
    expect(listing?.headers.authorization).toMatch(/^Basic /);
  });

  it("answers 503 when Redis can't be reached: without the lock, GitHub isn't asked", async () => {
    const ada = await linkedUser();
    const before = await accountOf(ada.id);
    vi.spyOn(redis, 'set').mockRejectedValueOnce(new Error('Redis is down'));

    const response = await sync(ada.id);

    expect(response.status).toBe(503);
    expect(apiErrorSchema.parse(response.body).error.code).toBe('SERVICE_UNAVAILABLE');
    expect(github.requests).toEqual([]);
    expect(await accountOf(ada.id)).toEqual(before);
  });

  it.each([
    [
      'the GitHub account is unlinked',
      (id: string) => db.delete(githubAccounts).where(eq(githubAccounts.userId, id)),
    ],
    ['the person deletes their account', (id: string) => db.delete(users).where(eq(users.id, id))],
  ])('writes nothing when %s while GitHub is answering', async (_name, remove) => {
    const ada = await linkedUser();
    // Another list than before: a 304 would have nothing to write anyway.
    github.repos.set(101, [{ id: 1004, name: 'telescope' }]);
    github.reposDelayMs = 300;

    const answer = sync(ada.id);
    await vi.waitFor(() => {
      expect(github.requestsTo('GET', '/users/ada-gh/repos')).toHaveLength(1);
    });
    await remove(ada.id);

    expect((await answer).status).toBe(404);
    expect(await db.$count(githubAccounts)).toBe(0);
    expect(await db.$count(githubRepositories)).toBe(0);
  });

  it('answers 404 when no account is linked', async () => {
    const ada = await createUser();
    const response = await sync(ada.id);
    expect(response.status).toBe(404);
    expect(apiErrorSchema.parse(response.body).error.code).toBe('NOT_FOUND');
  });

  it('is rate-limited per user: 10 refreshes an hour', async () => {
    const ada = await linkedUser();
    for (let i = 0; i < 10; i += 1) expect((await sync(ada.id)).status).toBe(200);
    expect((await sync(ada.id)).status).toBe(429);
  });
});
