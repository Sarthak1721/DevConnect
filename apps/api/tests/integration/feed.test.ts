import {
  apiErrorSchema,
  apiSuccessSchema,
  listMetaSchema,
  type Post,
  postSchema,
} from '@devconnect/shared';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createApp } from '../../src/app';
import { db } from '../../src/db/client';
import { findCounterDrift } from '../../src/db/counter-drift';
import { follows, posts, users } from '../../src/db/schema';
import { resetDatabase, resetRedis } from '../helpers/db';
import { accessTokenFor, createPost, createUser, follow } from '../helpers/factories';

const app = createApp();
const listResponse = apiSuccessSchema(z.array(postSchema)).extend({ meta: listMetaSchema });

beforeEach(async () => {
  await Promise.all([resetDatabase(), resetRedis()]);
});

afterEach(async () => {
  expect(await findCounterDrift(db)).toEqual([]);
});

async function bearer(userId: string): Promise<string> {
  return `Bearer ${await accessTokenFor(userId)}`;
}

async function getFeed(userId: string, query = '') {
  return request(app)
    .get(`/api/v1/feed${query}`)
    .set('Authorization', await bearer(userId));
}

async function page(userId: string, query = '') {
  const response = await getFeed(userId, query);
  expect(response.status, query).toBe(200);
  return listResponse.parse(response.body);
}

/** Every page of the feed, following nextCursor. */
async function allPages(userId: string, limit: number): Promise<Post[][]> {
  const pages: Post[][] = [];
  let cursor: string | null = null;
  do {
    const query: string = `?limit=${limit}${cursor ? `&cursor=${cursor}` : ''}`;
    const body = await page(userId, query);
    pages.push(body.data);
    cursor = body.meta.nextCursor;
  } while (cursor !== null && pages.length < 500);
  return pages;
}

const contents = (list: Post[]) => list.map((post) => post.content);

/** A post `minutes` ago. */
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);

describe('GET /feed', () => {
  it("lists followed people's posts only, newest first, as Post JSON", async () => {
    const [me, ada, grace, stranger] = [
      await createUser(),
      await createUser(),
      await createUser(),
      await createUser(),
    ];
    await follow(me.id, ada.id);
    await follow(me.id, grace.id);
    await follow(stranger.id, me.id); // following me doesn't put their posts in my feed
    const createdAt = new Date('2026-12-20T09:30:00.123Z');
    const oldest = await createPost(ada.id, { content: 'oldest', createdAt });
    await createPost(grace.id, { content: 'middle', createdAt: minutesAgo(3) });
    await createPost(ada.id, { content: 'newest', createdAt: minutesAgo(1) });
    await createPost(me.id, { content: 'my own' });
    await createPost(stranger.id, { content: 'a stranger' });

    const response = await getFeed(me.id);

    expect(contents(listResponse.parse(response.body).data)).toEqual([
      'newest',
      'middle',
      'oldest',
    ]);
    // The raw body: exactly the Post fields, nothing extra.
    const body = response.body as { data: unknown[]; meta: unknown };
    expect(body.data[2]).toEqual({
      id: oldest.id,
      author: { username: ada.username, name: ada.name, avatarUrl: null },
      content: 'oldest',
      image: null,
      createdAt: '2026-12-20T09:30:00.123Z',
      editedAt: null,
      likeCount: 0,
      commentCount: 0,
    });
    expect(body.meta).toEqual({ nextCursor: null });
  });

  it('answers [] when following nobody, or only people without posts', async () => {
    const [me, silent] = [await createUser(), await createUser()];
    await createPost(me.id);
    await createPost((await createUser()).id);
    const empty = { success: true, data: [], meta: { nextCursor: null } };

    expect((await getFeed(me.id)).body).toEqual(empty);
    await follow(me.id, silent.id);
    expect((await getFeed(me.id)).body).toEqual(empty);
  });

  it('gains posts with a follow and loses them with an unfollow', async () => {
    const [me, ada] = [await createUser(), await createUser()];
    await createPost(ada.id, { content: 'from ada' });
    const token = await bearer(me.id);
    const url = `/api/v1/users/${ada.username}/follow`;

    expect((await request(app).put(url).set('Authorization', token)).status).toBe(201);
    expect(contents((await page(me.id)).data)).toEqual(['from ada']);
    expect((await request(app).delete(url).set('Authorization', token)).status).toBe(200);
    expect((await page(me.id)).data).toEqual([]);
  });

  it('drops a deleted post, and every post of a deleted account', async () => {
    const [me, ada, grace] = [await createUser(), await createUser(), await createUser()];
    await follow(me.id, ada.id);
    await follow(me.id, grace.id);
    const gone = await createPost(ada.id, { content: 'gone', createdAt: minutesAgo(3) });
    await createPost(ada.id, { content: 'kept', createdAt: minutesAgo(2) });
    await createPost(grace.id, { content: 'from grace', createdAt: minutesAgo(1) });

    await db.delete(posts).where(eq(posts.id, gone.id));
    expect(contents((await page(me.id)).data)).toEqual(['from grace', 'kept']);
    await db.delete(users).where(eq(users.id, grace.id));
    expect(contents((await page(me.id)).data)).toEqual(['kept']);
  });

  it('answers [] when the account was deleted while its token is still valid', async () => {
    const [me, ada] = [await createUser(), await createUser()];
    await follow(me.id, ada.id);
    await createPost(ada.id);
    await db.delete(users).where(eq(users.id, me.id));
    expect((await page(me.id)).data).toEqual([]);
  });
});

describe('GET /feed: pages', () => {
  it('pages without gaps or repeats when posts of several authors share a created_at', async () => {
    const me = await createUser();
    const createdAt = new Date('2026-12-19T09:30:00.123Z');
    const ids: string[] = [];
    for (let author = 0; author < 3; author += 1) {
      const { id } = await createUser();
      await follow(me.id, id);
      for (let i = 0; i < 3; i += 1) ids.push((await createPost(id, { createdAt })).id);
    }
    // Equal times: the id decides the order (descending).
    const expected = [...ids].sort().reverse();

    const pages = await allPages(me.id, 2);

    expect(pages.map((p) => p.length)).toEqual([2, 2, 2, 2, 1]);
    expect(pages.flat().map((post) => post.id)).toEqual(expected);
  });

  it('continues after the cursor when new posts arrive between two pages', async () => {
    const [me, ada] = [await createUser(), await createUser()];
    await follow(me.id, ada.id);
    for (let i = 1; i <= 4; i += 1) {
      await createPost(ada.id, { content: `old ${i}`, createdAt: minutesAgo(i) });
    }

    const first = await page(me.id, '?limit=2');
    await createPost(ada.id, { content: 'brand new' });
    const second = await page(me.id, `?limit=2&cursor=${first.meta.nextCursor}`);

    expect(contents([...first.data, ...second.data])).toEqual(['old 1', 'old 2', 'old 3', 'old 4']);
    expect(second.meta.nextCursor).toBeNull();
    expect(contents((await page(me.id, '?limit=1')).data)).toEqual(['brand new']);
  });

  it('fills a whole page from one author, 20 posts by default', async () => {
    const [me, busy, slow] = [await createUser(), await createUser(), await createUser()];
    await follow(me.id, busy.id);
    await follow(me.id, slow.id);
    await createPost(slow.id, { content: 'slow', createdAt: minutesAgo(100) });
    for (let i = 0; i < 21; i += 1) {
      await createPost(busy.id, { content: `busy ${i}`, createdAt: minutesAgo(i) });
    }

    const first = await page(me.id);
    expect(contents(first.data)).toEqual(Array.from({ length: 20 }, (_, i) => `busy ${i}`));
    const second = await page(me.id, `?cursor=${first.meta.nextCursor}`);
    expect(contents(second.data)).toEqual(['busy 20', 'slow']);
  });

  it('accepts limit 1 to 50, and refuses other limits and malformed cursors with 400', async () => {
    const [me, ada] = [await createUser(), await createUser()];
    await follow(me.id, ada.id);
    for (let i = 0; i < 2; i += 1) await createPost(ada.id);
    expect((await page(me.id, '?limit=1')).data).toHaveLength(1);
    expect((await page(me.id, '?limit=50')).data).toHaveLength(2);

    for (const query of [
      'limit=0',
      'limit=51',
      'limit=abc',
      'limit=1&limit=2',
      'cursor=nope',
      'cursor=',
    ]) {
      const response = await getFeed(me.id, `?${query}`);
      expect(response.status, query).toBe(400);
      expect(apiErrorSchema.parse(response.body).error.code).toBe('VALIDATION_ERROR');
    }
  });

  it('needs an access token', async () => {
    const response = await request(app).get('/api/v1/feed');
    expect(response.status).toBe(401);
    expect(apiErrorSchema.parse(response.body).error.code).toBe('UNAUTHENTICATED');
  });
});

/** A small seeded generator (mulberry32), so a failing run can be repeated exactly. */
function randomFrom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('GET /feed: against a reference query', () => {
  it.each([1, 2])(
    'gives the same pages as a plain join, on random data (seed %i)',
    async (seed) => {
      const random = randomFrom(seed);
      const pick = (n: number) => Math.floor(random() * n);
      const people = await Promise.all(Array.from({ length: 30 }, () => createUser()));
      const idOf = (n: number) => people[n]?.id ?? '';

      // 400 posts on 40 different times, so ties are common; low numbers post more.
      await db.insert(posts).values(
        Array.from({ length: 400 }, (_, n) => ({
          authorId: idOf(Math.floor(random() ** 2 * people.length)),
          content: `post ${n}`,
          createdAt: new Date(Date.UTC(2026, 11, 1) + pick(40) * 60_000),
        })),
      );
      const pairs = people.flatMap((_, follower) =>
        people.flatMap((_, followee) =>
          // Person 0 follows nobody, person 29 nearly everyone.
          follower !== followee && random() < follower / (people.length - 1)
            ? [{ followerId: idOf(follower), followeeId: idOf(followee) }]
            : [],
        ),
      );
      await db.insert(follows).values(pairs);

      for (const viewer of [0, 1, 5, 15, 29]) {
        const { rows } = await db.execute<{ id: string }>(sql`
        select p.id from posts as p join follows as f on f.followee_id = p.author_id
         where f.follower_id = ${idOf(viewer)}
         order by p.created_at desc, p.id desc`);
        const expected = rows.map((row) => row.id);
        for (const limit of [7, 20, 50]) {
          const pages = await allPages(idOf(viewer), limit);
          const label = `seed ${seed}, viewer ${viewer}, limit ${limit}`;
          expect(
            pages.flat().map((post) => post.id),
            label,
          ).toEqual(expected);
          // Every page but the last is full.
          expect(pages, label).toHaveLength(Math.max(1, Math.ceil(expected.length / limit)));
        }
      }
    },
  );
});
