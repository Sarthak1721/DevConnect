import { apiErrorSchema, apiSuccessSchema, githubLinkStartSchema } from '@devconnect/shared';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app';
import { db } from '../../src/db/client';
import { githubAccounts, githubRepositories } from '../../src/db/schema';
import { redis } from '../../src/lib/redis';
import { resetDatabase, resetRedis } from '../helpers/db';
import { accessTokenFor, createUser } from '../helpers/factories';
import { FAKE_GITHUB_ORIGIN, FakeGithub } from '../helpers/fake-github';

const app = createApp();
const github = new FakeGithub();
const WEB_ORIGIN = 'http://localhost:3000';
const CALLBACK = `${WEB_ORIGIN}/api/v1/github/callback`;
const linkStartResponse = apiSuccessSchema(githubLinkStartSchema);

beforeAll(() => github.start());
afterAll(() => github.stop());
beforeEach(async () => {
  await Promise.all([resetDatabase(), resetRedis()]);
  github.reset();
  github.addUser({ id: 101, login: 'ada-gh' }, [{ id: 1001, name: 'engine', stargazers_count: 5 }]);
  github.addUser({ id: 202, login: 'linus-gh' }, [{ id: 2001, name: 'kernel' }]);
});

/** POST /github/link as `userId`: the authorize URL and the binding cookie's value. */
async function startLink(userId: string) {
  const response = await request(app)
    .post('/api/v1/github/link')
    .set('Authorization', `Bearer ${await accessTokenFor(userId)}`)
    .set('Origin', WEB_ORIGIN);
  expect(response.status).toBe(200);
  return {
    authorizeUrl: linkStartResponse.parse(response.body).data.authorizeUrl,
    cookie: linkCookieOf(response.headers['set-cookie']),
    setCookie: setCookieLine(response.headers['set-cookie']),
  };
}

function setCookieLine(header: unknown): string {
  const lines = Array.isArray(header) ? (header as string[]) : [];
  const line = lines.find((value) => value.startsWith('dc_gh_link='));
  if (line === undefined) throw new Error('expected a dc_gh_link cookie');
  return line;
}

function linkCookieOf(header: unknown): string {
  return decodeURIComponent(setCookieLine(header).split(';')[0]?.split('=')[1] ?? '');
}

/** GET /github/callback as the browser would arrive from GitHub. */
function callback(params: URLSearchParams, cookie?: string) {
  const call = request(app).get(`/api/v1/github/callback?${params.toString()}`);
  return cookie === undefined ? call : call.set('Cookie', `dc_gh_link=${cookie}`);
}

/** The whole flow: start as `userId`, approve at GitHub as `githubUserId`, come back. */
async function link(userId: string, githubUserId: number) {
  const { authorizeUrl, cookie } = await startLink(userId);
  const params = await github.authorize(authorizeUrl, githubUserId);
  return callback(params, cookie);
}

function expectOutcome(response: request.Response, outcome: string) {
  expect(response.status).toBe(303);
  expect(response.headers.location).toBe(`${WEB_ORIGIN}/settings/profile?github=${outcome}`);
}

async function accountOf(userId: string) {
  const [account] = await db.select().from(githubAccounts).where(eq(githubAccounts.userId, userId));
  return account;
}

describe('POST /api/v1/github/link', () => {
  it('answers an authorize URL with PKCE and no scope, and sets the binding cookie', async () => {
    const ada = await createUser();
    const { authorizeUrl, cookie, setCookie } = await startLink(ada.id);

    const url = new URL(authorizeUrl);
    expect(url.origin + url.pathname).toBe(`${FAKE_GITHUB_ORIGIN}/login/oauth/authorize`);
    expect([...url.searchParams.keys()].sort()).toEqual(
      ['client_id', 'code_challenge', 'code_challenge_method', 'redirect_uri', 'state'].sort(),
    );
    expect(url.searchParams.get('client_id')).toBe('Ov23liIntegrationTests');
    expect(url.searchParams.get('redirect_uri')).toBe(CALLBACK);
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(url.searchParams.get('state')).toMatch(/^[A-Za-z0-9_-]{43}$/);

    expect(cookie).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(setCookie).toContain('Path=/api/v1/github/callback');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('Secure');
    expect(setCookie).toContain('SameSite=Lax');
    expect(setCookie).toContain('Max-Age=600');
    expect(setCookie).not.toContain('Domain');
  });

  it('stores only hashes of the state in Redis, with a 10-minute expiry', async () => {
    const ada = await createUser();
    const { authorizeUrl } = await startLink(ada.id);
    const state = new URL(authorizeUrl).searchParams.get('state') ?? '';

    const keys = await redis.keys('gh:link:*');
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatch(/^gh:link:[0-9a-f]{64}$/);
    expect(keys[0]).not.toContain(state);
    const ttl = await redis.ttl(keys[0] ?? '');
    expect(ttl).toBeGreaterThan(590);
    expect(ttl).toBeLessThanOrEqual(600);
  });

  it('refuses a request without the web app Origin (it sets a cookie)', async () => {
    const ada = await createUser();
    const response = await request(app)
      .post('/api/v1/github/link')
      .set('Authorization', `Bearer ${await accessTokenFor(ada.id)}`);
    expect(response.status).toBe(403);
  });

  it('requires an access token', async () => {
    const response = await request(app).post('/api/v1/github/link').set('Origin', WEB_ORIGIN);
    expect(response.status).toBe(401);
  });

  it('answers 503 when Redis is unavailable, because the state cannot be stored', async () => {
    const ada = await createUser();
    const spy = vi.spyOn(redis, 'set').mockRejectedValueOnce(new Error('Redis is down'));
    try {
      const response = await request(app)
        .post('/api/v1/github/link')
        .set('Authorization', `Bearer ${await accessTokenFor(ada.id)}`)
        .set('Origin', WEB_ORIGIN);
      expect(response.status).toBe(503);
      expect(apiErrorSchema.parse(response.body).error.code).toBe('SERVICE_UNAVAILABLE');
    } finally {
      spy.mockRestore();
    }
  });

  it('is rate-limited per user: 10 attempts in 15 minutes', async () => {
    const ada = await createUser();
    const token = await accessTokenFor(ada.id);
    for (let i = 0; i < 10; i += 1) {
      await request(app)
        .post('/api/v1/github/link')
        .set('Authorization', `Bearer ${token}`)
        .set('Origin', WEB_ORIGIN)
        .expect(200);
    }
    const response = await request(app)
      .post('/api/v1/github/link')
      .set('Authorization', `Bearer ${token}`)
      .set('Origin', WEB_ORIGIN);
    expect(response.status).toBe(429);
  });
});

describe('GET /api/v1/github/callback', () => {
  it('links the account GitHub vouches for, deletes the grant, and clears the cookie', async () => {
    const ada = await createUser();

    const response = await link(ada.id, 101);

    expectOutcome(response, 'linked');
    expect(await accountOf(ada.id)).toMatchObject({ githubUserId: 101, login: 'ada-gh' });
    // The token was used for GET /user once, then the grant (with every token) was deleted.
    expect(github.requestsTo('GET', '/user')).toHaveLength(1);
    expect(github.deletedGrants).toHaveLength(1);
    expect(github.tokens.size).toBe(0);
    const cleared = setCookieLine(response.headers['set-cookie']);
    expect(cleared).toContain('Path=/api/v1/github/callback');
    expect(cleared).toContain('Expires=Thu, 01 Jan 1970');
  });

  it('still links when deleting the grant fails (best effort)', async () => {
    const ada = await createUser();
    github.failGrantDeletion = true;

    expectOutcome(await link(ada.id, 101), 'linked');
    expect(await accountOf(ada.id)).toBeDefined();
  });

  it('rejects a callback without the binding cookie, or with another one', async () => {
    const ada = await createUser();
    const first = await startLink(ada.id);
    expectOutcome(await callback(await github.authorize(first.authorizeUrl, 101)), 'expired');

    const second = await startLink(ada.id);
    const params = await github.authorize(second.authorizeUrl, 101);
    expectOutcome(await callback(params, first.cookie), 'expired');

    expect(await accountOf(ada.id)).toBeUndefined();
    // Nothing was exchanged: the check comes before any call with the code.
    expect(github.requestsTo('POST', '/login/oauth/access_token')).toHaveLength(0);
  });

  it("stops the account-linking CSRF: a victim can't finish an attacker's link", async () => {
    const attacker = await createUser();
    const victim = await createUser();
    // The attacker starts a link and approves at GitHub... but sends the callback URL to the
    // victim, whose browser has no (or another) binding cookie.
    const { authorizeUrl } = await startLink(attacker.id);
    const params = await github.authorize(authorizeUrl, 202);
    const victimsOwn = await startLink(victim.id);

    expectOutcome(await callback(params, victimsOwn.cookie), 'expired');
    expect(await accountOf(attacker.id)).toBeUndefined();
    expect(await accountOf(victim.id)).toBeUndefined();
  });

  it('accepts a state only once', async () => {
    const ada = await createUser();
    const { authorizeUrl, cookie } = await startLink(ada.id);
    const params = await github.authorize(authorizeUrl, 101);

    expectOutcome(await callback(params, cookie), 'linked');
    expectOutcome(await callback(params, cookie), 'expired');
  });

  it('rejects an expired state', async () => {
    const ada = await createUser();
    const { authorizeUrl, cookie } = await startLink(ada.id);
    const params = await github.authorize(authorizeUrl, 101);
    await redis.flushDb(); // what the 10-minute expiry does

    expectOutcome(await callback(params, cookie), 'expired');
    expect(await accountOf(ada.id)).toBeUndefined();
  });

  it('rejects a missing or unknown state', async () => {
    expectOutcome(await callback(new URLSearchParams({ code: 'x' })), 'expired');
    expectOutcome(await callback(new URLSearchParams({ code: 'x', state: 'made-up' })), 'expired');
    expectOutcome(await callback(new URLSearchParams('state=a&state=b&code=x')), 'expired');
  });

  it('reports a denial as cancelled, and burns the state', async () => {
    const ada = await createUser();
    const { authorizeUrl, cookie } = await startLink(ada.id);

    const params = await github.authorize(authorizeUrl, 101, { deny: true });
    expect(params.get('error')).toBe('access_denied');
    expectOutcome(await callback(params, cookie), 'cancelled');
    expect(await redis.keys('gh:link:*')).toHaveLength(0);
    expect(await accountOf(ada.id)).toBeUndefined();
  });

  it('reports a GitHub account linked to someone else as taken, and changes nothing', async () => {
    const ada = await createUser();
    const linus = await createUser();
    expectOutcome(await link(ada.id, 101), 'linked');

    expectOutcome(await link(linus.id, 101), 'taken');
    expect(await accountOf(linus.id)).toBeUndefined();
    expect(await accountOf(ada.id)).toMatchObject({ githubUserId: 101 });
  });

  it("replaces the user's previous GitHub account, and its snapshot with it", async () => {
    const ada = await createUser();
    expectOutcome(await link(ada.id, 101), 'linked');
    await db.insert(githubRepositories).values({
      userId: ada.id,
      githubRepoId: 1001,
      name: 'engine',
      htmlUrl: 'https://github.com/ada-gh/engine',
    });

    expectOutcome(await link(ada.id, 202), 'linked');

    expect(await accountOf(ada.id)).toMatchObject({ githubUserId: 202, login: 'linus-gh' });
    const repos = await db
      .select({ id: githubRepositories.githubRepoId })
      .from(githubRepositories)
      .where(eq(githubRepositories.userId, ada.id));
    expect(repos.map((repo) => repo.id)).not.toContain(1001);
  });

  it('reports a failed code exchange as an error', async () => {
    const ada = await createUser();
    github.failTokenExchange = true;

    expectOutcome(await link(ada.id, 101), 'error');
    expect(await accountOf(ada.id)).toBeUndefined();
  });

  it('reports an error when GitHub fails after the exchange', async () => {
    const ada = await createUser();
    const { authorizeUrl, cookie } = await startLink(ada.id);
    const params = await github.authorize(authorizeUrl, 101);
    github.apiMode = 'server_error';

    expectOutcome(await callback(params, cookie), 'error');
    expect(await accountOf(ada.id)).toBeUndefined();
  });

  it('reports an error when the account was deleted during the flow', async () => {
    const ada = await createUser();
    const { authorizeUrl, cookie } = await startLink(ada.id);
    const params = await github.authorize(authorizeUrl, 101);
    await resetDatabase();

    expectOutcome(await callback(params, cookie), 'error');
  });
});
