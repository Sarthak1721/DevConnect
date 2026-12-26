import {
  apiErrorSchema,
  apiSuccessSchema,
  encodeCursor,
  followResultSchema,
  followStateSchema,
  type FollowUser,
  followUserSchema,
  listMetaSchema,
  publicProfileSchema,
} from '@devconnect/shared';
import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createApp } from '../../src/app';
import { db } from '../../src/db/client';
import { findCounterDrift } from '../../src/db/counter-drift';
import { follows, profiles, users } from '../../src/db/schema';
import { resetDatabase, resetRedis, userCounts, waitForLock } from '../helpers/db';
import { accessTokenFor, createPost, createUser, follow } from '../helpers/factories';

const app = createApp();
const followResponse = apiSuccessSchema(followResultSchema);
const statesResponse = apiSuccessSchema(z.array(followStateSchema));
const listResponse = apiSuccessSchema(z.array(followUserSchema)).extend({ meta: listMetaSchema });
const profileResponse = apiSuccessSchema(publicProfileSchema);

type User = Awaited<ReturnType<typeof createUser>>;

beforeEach(async () => {
  await Promise.all([resetDatabase(), resetRedis()]);
});

// The invariant behind every test here: stored counter = count(*) of the rows it summarizes.
afterEach(async () => {
  expect(await findCounterDrift(db)).toEqual([]);
});

async function bearer(userId: string): Promise<string> {
  return `Bearer ${await accessTokenFor(userId)}`;
}

const path = (username: string) => `/api/v1/users/${username}/follow`;

async function put(userId: string, username: string) {
  return request(app)
    .put(path(username))
    .set('Authorization', await bearer(userId));
}

async function del(userId: string, username: string) {
  return request(app)
    .delete(path(username))
    .set('Authorization', await bearer(userId));
}

function errorCode(body: unknown) {
  return apiErrorSchema.parse(body).error.code;
}

function followRows(followerId: string, followeeId: string): Promise<number> {
  return db.$count(
    follows,
    and(eq(follows.followerId, followerId), eq(follows.followeeId, followeeId)),
  );
}

describe('PUT /users/:username/follow', () => {
  it('answers 201 when it creates the follow, then 200: one row, both counts + 1', async () => {
    const [ada, linus] = [await createUser(), await createUser()];

    const first = await put(ada.id, linus.username);
    expect(first.status).toBe(201);
    expect(followResponse.parse(first.body).data).toEqual({ following: true, followerCount: 1 });

    // Upper case finds the same user, as in GET /users/:username.
    const again = await put(ada.id, linus.username.toUpperCase());
    expect(again.status).toBe(200);
    expect(followResponse.parse(again.body).data).toEqual({ following: true, followerCount: 1 });

    expect(await followRows(ada.id, linus.id)).toBe(1);
    expect(await userCounts(ada.id)).toMatchObject({ followingCount: 1, followerCount: 0 });
    expect(await userCounts(linus.id)).toMatchObject({ followingCount: 0, followerCount: 1 });
  });

  it('answers 404 for an unknown user and a malformed username', async () => {
    const ada = await createUser();
    for (const username of ['nobody-here', '-nope', 'me', 'a'.repeat(31)]) {
      const response = await put(ada.id, username);
      expect(response.status, username).toBe(404);
      expect(errorCode(response.body)).toBe('NOT_FOUND');
    }
  });

  it('answers 400 for yourself, and changes nothing', async () => {
    const ada = await createUser();
    const response = await put(ada.id, ada.username);
    expect(response.status).toBe(400);
    expect(errorCode(response.body)).toBe('VALIDATION_ERROR');
    expect(await userCounts(ada.id)).toMatchObject({ followingCount: 0, followerCount: 0 });
  });

  it('answers 401 when the account was deleted while its token is still valid', async () => {
    const [ada, linus] = [await createUser(), await createUser()];
    const token = await bearer(ada.id);
    await db.delete(users).where(eq(users.id, ada.id));

    const response = await request(app).put(path(linus.username)).set('Authorization', token);

    expect(response.status).toBe(401);
    expect(errorCode(response.body)).toBe('UNAUTHENTICATED');
  });

  it('needs an access token, for DELETE too', async () => {
    const linus = await createUser();
    expect((await request(app).put(path(linus.username))).status).toBe(401);
    expect((await request(app).delete(path(linus.username))).status).toBe(401);
  });

  it('allows 50 changes per 15 minutes, PUT and DELETE together, then 429', async () => {
    const [ada, linus] = [await createUser(), await createUser()];
    const token = await bearer(ada.id);
    // Malformed usernames cost no attempt (validation first).
    for (let i = 0; i < 3; i += 1) expect((await put(ada.id, '-nope')).status).toBe(404);

    for (let i = 0; i < 50; i += 1) {
      const url = path(linus.username);
      const sent = i % 2 === 0 ? request(app).put(url) : request(app).delete(url);
      expect((await sent.set('Authorization', token)).status).toBeLessThan(300);
    }
    const limited = await request(app).put(path(linus.username)).set('Authorization', token);

    expect(limited.status).toBe(429);
    expect(errorCode(limited.body)).toBe('RATE_LIMITED');
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
  });
});

describe('DELETE /users/:username/follow', () => {
  it('answers 200, also when there was no follow; the counts go back', async () => {
    const [ada, linus] = [await createUser(), await createUser()];
    await follow(ada.id, linus.id);
    await follow(linus.id, ada.id); // the other direction must survive

    for (let i = 0; i < 2; i += 1) {
      const response = await del(ada.id, linus.username);
      expect(response.status).toBe(200);
      expect(followResponse.parse(response.body).data).toEqual({
        following: false,
        followerCount: 0,
      });
    }
    expect(await userCounts(ada.id)).toMatchObject({ followingCount: 0, followerCount: 1 });
    expect(await followRows(linus.id, ada.id)).toBe(1);
  });

  it('answers 200 for yourself: there is nothing to remove', async () => {
    const [ada, linus] = [await createUser(), await createUser()];
    await follow(linus.id, ada.id);
    const response = await del(ada.id, ada.username);
    expect(response.status).toBe(200);
    expect(followResponse.parse(response.body).data).toEqual({
      following: false,
      followerCount: 1,
    });
  });

  it('answers 404 for an unknown user and a malformed username', async () => {
    const ada = await createUser();
    expect((await del(ada.id, 'nobody-here')).status).toBe(404);
    expect((await del(ada.id, '-nope')).status).toBe(404);
  });
});

describe('concurrent follows', () => {
  it('A follows B while B follows A: no deadlock, all four counts right', async () => {
    const [a, b] = [await createUser(), await createUser()];
    const [tokenA, tokenB] = [await bearer(a.id), await bearer(b.id)];
    const both = (method: 'put' | 'delete') =>
      Promise.all([
        request(app)[method](path(b.username)).set('Authorization', tokenA),
        request(app)[method](path(a.username)).set('Authorization', tokenB),
      ]);

    // Many rounds: a wrong lock order would only deadlock when the two really overlap.
    for (let round = 0; round < 20; round += 1) {
      expect((await both('put')).map((response) => response.status)).toEqual([201, 201]);
      for (const user of [a, b]) {
        expect(await userCounts(user.id)).toMatchObject({ followerCount: 1, followingCount: 1 });
      }
      expect((await both('delete')).map((response) => response.status)).toEqual([200, 200]);
    }
    for (const user of [a, b]) {
      expect(await userCounts(user.id)).toMatchObject({ followerCount: 0, followingCount: 0 });
    }
  });

  it('20 users following one at the same moment: follower_count 20 = count(*)', async () => {
    const star = await createUser();
    const fans = await Promise.all(Array.from({ length: 20 }, () => createUser()));
    const tokens = await Promise.all(fans.map((fan) => bearer(fan.id)));

    const responses = await Promise.all(
      tokens.map((token) => request(app).put(path(star.username)).set('Authorization', token)),
    );

    expect(responses.map((response) => response.status)).toEqual(Array(20).fill(201));
    expect(await db.$count(follows, eq(follows.followeeId, star.id))).toBe(20);
    expect(await userCounts(star.id)).toMatchObject({ followerCount: 20 });
    const counts = responses.map((r) => followResponse.parse(r.body).data.followerCount);
    expect(Math.max(...counts)).toBe(20);
  });

  it('one user sending 10 PUTs at once: one row, exactly one 201', async () => {
    const [ada, linus] = [await createUser(), await createUser()];
    const token = await bearer(ada.id);
    const responses = await Promise.all(
      Array.from({ length: 10 }, () =>
        request(app).put(path(linus.username)).set('Authorization', token),
      ),
    );
    expect(responses.filter((response) => response.status === 201)).toHaveLength(1);
    expect(responses.filter((response) => response.status === 200)).toHaveLength(9);
    expect(await userCounts(linus.id)).toMatchObject({ followerCount: 1 });
  });
});

describe('a follow while one of the two accounts is being deleted', () => {
  /** Ada follows Linus. That request has begun, and waits, when the deletion is complete. */
  async function followDuringDeletionOf(who: 'ada' | 'linus') {
    const people = { ada: await createUser(), linus: await createUser() };
    let answer: ReturnType<typeof put> | undefined;
    await db.transaction(async (tx) => {
      await tx.delete(users).where(eq(users.id, people[who].id));
      answer = put(people.ada.id, people.linus.username);
      await waitForLock();
    });
    return answer;
  }

  it('answers 404 when it was the person to follow', async () => {
    const response = await followDuringDeletionOf('linus');
    expect(response?.status).toBe(404);
    expect(errorCode(response?.body)).toBe('NOT_FOUND');
  });

  it('answers 401 when it was their own account', async () => {
    const response = await followDuringDeletionOf('ada');
    expect(response?.status).toBe(401);
    expect(errorCode(response?.body)).toBe('UNAUTHENTICATED');
  });
});

/** Every page of a list, following nextCursor. */
async function allPages(url: string, limit: number): Promise<FollowUser[][]> {
  const pages: FollowUser[][] = [];
  let cursor: string | null = null;
  do {
    const query: string = `?limit=${limit}${cursor ? `&cursor=${cursor}` : ''}`;
    const response = await request(app).get(`${url}${query}`);
    expect(response.status).toBe(200);
    const parsed = listResponse.parse(response.body);
    pages.push(parsed.data);
    cursor = parsed.meta.nextCursor;
  } while (cursor !== null && pages.length < 50);
  return pages;
}

describe.each(['followers', 'following'] as const)('GET /users/:username/%s', (kind) => {
  const url = (username: string) => `/api/v1/users/${username}/${kind}`;

  /** One row of `owner`'s list: `other`, with a follow made at this time. */
  async function listed(owner: User, other: User, createdAt: string) {
    await db.insert(follows).values({
      followerId: kind === 'followers' ? other.id : owner.id,
      followeeId: kind === 'followers' ? owner.id : other.id,
      createdAt: new Date(createdAt),
    });
  }

  it('lists the newest follow first, with exactly the public fields and no token', async () => {
    const [owner, older, newer] = [await createUser(), await createUser(), await createUser()];
    await db.update(profiles).set({ headline: 'Rust' }).where(eq(profiles.userId, newer.id));
    await listed(owner, older, '2026-12-01T10:00:00.000Z');
    await listed(owner, newer, '2026-12-02T10:00:00.000Z');

    const response = await request(app).get(url(owner.username.toUpperCase()));

    expect(response.status).toBe(200);
    // The raw body: nothing extra (an id, the follow time) may be there.
    expect(response.body).toEqual({
      success: true,
      data: [
        { username: newer.username, name: newer.name, headline: 'Rust', avatarUrl: null },
        { username: older.username, name: older.name, headline: null, avatarUrl: null },
      ],
      meta: { nextCursor: null },
    });
  });

  it('pages without gaps or repeats when follows share a created_at', async () => {
    const owner = await createUser();
    const others: User[] = [];
    // 1 newer, 7 in the same millisecond, 2 older.
    const times = [
      '2026-12-03T10:00:00.000Z',
      ...Array<string>(7).fill('2026-12-02T10:00:00.123Z'),
      '2026-12-01T10:00:00.001Z',
      '2026-12-01T10:00:00.000Z',
    ];
    for (const time of times) {
      const other = await createUser();
      others.push(other);
      await listed(owner, other, time);
    }

    const whole = (await allPages(url(owner.username), 50)).flat().map((user) => user.username);
    expect([...whole].sort()).toEqual(others.map((other) => other.username).sort());
    expect(whole[0]).toBe(others[0]?.username);
    expect(whole.slice(8)).toEqual([others[8]?.username, others[9]?.username]);

    for (const limit of [1, 3, 10]) {
      const pages = await allPages(url(owner.username), limit);
      expect(pages.flat().map((user) => user.username)).toEqual(whole);
      expect(pages.every((page) => page.length <= limit)).toBe(true);
      expect(pages).toHaveLength(Math.ceil(10 / limit));
    }
  });

  it('answers 20 rows by default', async () => {
    const owner = await createUser();
    for (let i = 0; i < 21; i += 1) {
      await listed(owner, await createUser(), '2026-12-02T10:00:00.000Z');
    }
    const { data, meta } = listResponse.parse((await request(app).get(url(owner.username))).body);
    expect(data).toHaveLength(20);
    expect(meta.nextCursor).not.toBeNull();
  });

  it('answers [] for nobody, and 404 for an unknown or malformed username', async () => {
    const owner = await createUser();
    const empty = await request(app).get(url(owner.username));
    expect(listResponse.parse(empty.body)).toMatchObject({ data: [], meta: { nextCursor: null } });

    for (const username of ['nobody-here', '-nope']) {
      const response = await request(app).get(url(username));
      expect(response.status).toBe(404);
      expect(errorCode(response.body)).toBe('NOT_FOUND');
    }
  });

  it.each([
    ['limit 0', '?limit=0'],
    ['limit 51', '?limit=51'],
    ['a limit that is no number', '?limit=ten'],
    ['a malformed cursor', '?cursor=nope'],
    [
      'the cursor of a post list (it holds an id)',
      `?cursor=${encodeCursor({ createdAt: '2026-12-02T10:00:00.000Z', id: '01953f2a-7c1e-7b40-9a11-3c5d2e8f4a10' })}`,
    ],
  ])('answers 400 for %s', async (_label, query) => {
    const owner = await createUser();
    const response = await request(app).get(`${url(owner.username)}${query}`);
    expect(response.status).toBe(400);
    expect(errorCode(response.body)).toBe('VALIDATION_ERROR');
  });
});

describe('GET /users/me/follow-states', () => {
  async function states(userId: string, query: string) {
    return request(app)
      .get(`/api/v1/users/me/follow-states${query}`)
      .set('Authorization', await bearer(userId));
  }

  it('answers flags both ways and live counts, in the order asked', async () => {
    const [me, idol, fan, mutual, stranger] = [
      await createUser(),
      await createUser(),
      await createUser(),
      await createUser(),
      await createUser(),
    ];
    await follow(me.id, idol.id);
    await follow(fan.id, me.id);
    await follow(me.id, mutual.id);
    await follow(mutual.id, me.id);
    await createPost(idol.id);

    const names = [stranger, mutual, me, fan, idol].map((user) => user.username);
    const response = await states(me.id, `?usernames=${names.join(',')},nobody-here`);

    expect(response.status).toBe(200);
    const row = (
      user: User,
      following: boolean,
      followsMe: boolean,
      [followerCount, followingCount, postCount]: [number, number, number],
    ) => ({
      username: user.username,
      following,
      followsMe,
      followerCount,
      followingCount,
      postCount,
    });
    // Unknown names are left out; the caller's own name is allowed, with both flags false.
    expect(statesResponse.parse(response.body).data).toEqual([
      row(stranger, false, false, [0, 0, 0]),
      row(mutual, true, true, [1, 1, 0]),
      row(me, false, false, [2, 2, 0]),
      row(fan, false, true, [0, 1, 0]),
      row(idol, true, false, [1, 0, 1]),
    ]);
  });

  it.each([
    ['no usernames', ''],
    ['empty', '?usernames='],
    ['a malformed username', '?usernames=-nope'],
    ['upper case', '?usernames=Ada'],
    ['a duplicate', '?usernames=ada,ada'],
    ['a repeated parameter', '?usernames=ada&usernames=linus'],
    ['51 names', `?usernames=${Array.from({ length: 51 }, (_, n) => `user-${n}`).join(',')}`],
  ])('answers 400 for %s', async (_label, query) => {
    const me = await createUser();
    const response = await states(me.id, query);
    expect(response.status).toBe(400);
    expect(errorCode(response.body)).toBe('VALIDATION_ERROR');
  });

  it('answers 50 names in one request, and needs an access token', async () => {
    const me = await createUser();
    const names = Array.from({ length: 50 }, (_, n) => `nobody-${n}`).join(',');
    const response = await states(me.id, `?usernames=${names}`);
    expect(response.status).toBe(200);
    expect(statesResponse.parse(response.body).data).toEqual([]);

    const anonymous = await request(app).get('/api/v1/users/me/follow-states?usernames=ada');
    expect(anonymous.status).toBe(401);
  });
});

describe('GET /users/:username', () => {
  it('carries the three counts', async () => {
    const [ada, linus, grace] = [await createUser(), await createUser(), await createUser()];
    await follow(linus.id, ada.id);
    await follow(grace.id, ada.id);
    await follow(ada.id, linus.id);
    await createPost(ada.id);

    const response = await request(app).get(`/api/v1/users/${ada.username}`);

    expect(profileResponse.parse(response.body).data).toMatchObject({
      followerCount: 2,
      followingCount: 1,
      postCount: 1,
    });
  });
});
