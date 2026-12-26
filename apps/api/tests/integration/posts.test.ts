import {
  apiErrorSchema,
  apiSuccessSchema,
  encodeCursor,
  type Post,
  listMetaSchema,
  postSchema,
} from '@devconnect/shared';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createApp } from '../../src/app';
import { db } from '../../src/db/client';
import { comments, postLikes, posts, users } from '../../src/db/schema';
import { resetDatabase, resetRedis, userCounts } from '../helpers/db';
import {
  accessTokenFor,
  createComment,
  createPost,
  createUser,
  likePost,
} from '../helpers/factories';

const app = createApp();
const postResponse = apiSuccessSchema(postSchema);
const listResponse = apiSuccessSchema(z.array(postSchema)).extend({ meta: listMetaSchema });
const UNKNOWN_ID = '01953f2a-7c1e-7b40-9a11-3c5d2e8f4a10';

beforeEach(async () => {
  await Promise.all([resetDatabase(), resetRedis()]);
});

async function bearer(userId: string): Promise<string> {
  return `Bearer ${await accessTokenFor(userId)}`;
}

async function create(userId: string, content: string) {
  return request(app)
    .post('/api/v1/posts')
    .set('Authorization', await bearer(userId))
    .send({ content });
}

async function edit(userId: string, id: string, content: string, expectedEditedAt: string | null) {
  return request(app)
    .patch(`/api/v1/posts/${id}`)
    .set('Authorization', await bearer(userId))
    .send({ content, expectedEditedAt });
}

/** The stored edited_at and updated_at of a post, as ISO strings. */
async function versions(id: string) {
  const [row] = await db
    .select({ editedAt: posts.editedAt, updatedAt: posts.updatedAt })
    .from(posts)
    .where(eq(posts.id, id));
  return {
    editedAt: row?.editedAt?.toISOString() ?? null,
    updatedAt: row?.updatedAt.toISOString(),
  };
}

function errorCode(body: unknown) {
  return apiErrorSchema.parse(body).error.code;
}

describe('POST /posts', () => {
  it('creates a post: 201, Location, the Post JSON, and post_count + 1', async () => {
    const ada = await createUser({ username: 'ada', name: 'Ada Lovelace' });

    const response = await create(ada.id, '  Fixed it:\r\n```ts\nconst x = 1;\n```  ');

    expect(response.status).toBe(201);
    const post = postResponse.parse(response.body).data;
    expect(response.headers.location).toBe(`/api/v1/posts/${post.id}`);
    expect(post).toEqual({
      id: post.id,
      author: { username: 'ada', name: 'Ada Lovelace', avatarUrl: null },
      // Trimmed, and the Windows line ending stored as \n.
      content: 'Fixed it:\n```ts\nconst x = 1;\n```',
      image: null,
      createdAt: post.createdAt,
      editedAt: null,
      likeCount: 0,
      commentCount: 0,
    });
    expect(post.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    // Exactly these keys (read before a schema strips unknown ones): no updated_at, no
    // public id of an image, no author id.
    const { data } = z.object({ data: z.record(z.string(), z.unknown()) }).parse(response.body);
    expect(Object.keys(data).sort()).toEqual(
      [
        'author',
        'commentCount',
        'content',
        'createdAt',
        'editedAt',
        'id',
        'image',
        'likeCount',
      ].sort(),
    );
    expect((await userCounts(ada.id))?.postCount).toBe(1);
  });

  it('refuses a bidi control character with a field message', async () => {
    const ada = await createUser();

    const response = await create(ada.id, 'looks fine \u202e but is not');

    expect(response.status).toBe(400);
    expect(apiErrorSchema.parse(response.body).error.details).toEqual([
      { path: 'content', message: 'Remove invisible text-direction characters.' },
    ]);
  });

  it('refuses empty and too-long content, and unknown fields', async () => {
    const ada = await createUser();
    const token = await bearer(ada.id);

    for (const body of [
      { content: '   ' },
      { content: 'x'.repeat(3001) },
      { content: 'hi', authorId: ada.id },
    ]) {
      const response = await request(app)
        .post('/api/v1/posts')
        .set('Authorization', token)
        .send(body);
      expect(response.status, JSON.stringify(body).slice(0, 40)).toBe(400);
    }
  });

  it('needs an access token', async () => {
    const response = await request(app).post('/api/v1/posts').send({ content: 'hi' });
    expect(response.status).toBe(401);
  });

  it('answers 401 when the account was deleted while its token is still valid', async () => {
    const ada = await createUser();
    const token = await bearer(ada.id);
    await db.delete(users).where(eq(users.id, ada.id));

    const response = await request(app)
      .post('/api/v1/posts')
      .set('Authorization', token)
      .send({ content: 'hi' });

    expect(response.status).toBe(401);
    expect(errorCode(response.body)).toBe('UNAUTHENTICATED');
  });

  it('allows 10 posts per 15 minutes, then answers 429 with Retry-After', async () => {
    const ada = await createUser();
    for (let i = 1; i <= 10; i += 1) {
      expect((await create(ada.id, `post ${i}`)).status).toBe(201);
    }

    const limited = await create(ada.id, 'post 11');

    expect(limited.status).toBe(429);
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
  });
});

describe('GET /posts/:id', () => {
  it('returns the post to anyone', async () => {
    const ada = await createUser({ username: 'ada' });
    const stored = await createPost(ada.id, { content: 'Hello' });

    const response = await request(app).get(`/api/v1/posts/${stored.id}`);

    expect(response.status).toBe(200);
    expect(postResponse.parse(response.body).data).toMatchObject({
      id: stored.id,
      content: 'Hello',
      author: { username: 'ada' },
      createdAt: stored.createdAt.toISOString(),
    });
  });

  it.each([
    ['an unknown id', UNKNOWN_ID],
    ['a malformed id', 'not-a-uuid'],
    ['an upper-case id', UNKNOWN_ID.toUpperCase()],
  ])('answers 404 for %s', async (_label, id) => {
    const response = await request(app).get(`/api/v1/posts/${id}`);
    expect(response.status).toBe(404);
    expect(errorCode(response.body)).toBe('NOT_FOUND');
  });
});

describe('PATCH /posts/:id', () => {
  it('sets edited_at on the first edit (NULL: GREATEST ignores it, so now())', async () => {
    const ada = await createUser();
    const stored = await createPost(ada.id, { content: 'first' });
    const before = Date.now();

    const response = await edit(ada.id, stored.id, 'second', null);

    expect(response.status).toBe(200);
    const post = postResponse.parse(response.body).data;
    expect(post.content).toBe('second');
    expect(post.editedAt).not.toBeNull();
    // now() is the transaction's start: within a few seconds of the request.
    expect(Math.abs(Date.parse(post.editedAt ?? '') - before)).toBeLessThan(5_000);
    expect((await versions(stored.id)).editedAt).toBe(post.editedAt);
  });

  it('moves edited_at forward on each real edit', async () => {
    const ada = await createUser();
    const stored = await createPost(ada.id, { content: 'v1' });
    const first = postResponse.parse((await edit(ada.id, stored.id, 'v2', null)).body).data;

    const second = postResponse.parse(
      (await edit(ada.id, stored.id, 'v3', first.editedAt)).body,
    ).data;

    expect(Date.parse(second.editedAt ?? '')).toBeGreaterThan(Date.parse(first.editedAt ?? ''));
  });

  it('grows edited_at by 1 ms even if now() is not later (same millisecond, clock step back)', async () => {
    const ada = await createUser();
    const stored = await createPost(ada.id, { content: 'v1' });
    // A version in the future stands in for "a previous edit in this very millisecond".
    const future = new Date(Date.now() + 60_000);
    await db.update(posts).set({ editedAt: future }).where(eq(posts.id, stored.id));

    const response = await edit(ada.id, stored.id, 'v2', future.toISOString());

    expect(response.status).toBe(200);
    expect(postResponse.parse(response.body).data.editedAt).toBe(
      new Date(future.getTime() + 1).toISOString(),
    );
  });

  it('keeps edited_at on a save that changes nothing, but updates updated_at', async () => {
    const ada = await createUser();
    const stored = await createPost(ada.id, { content: 'same' });
    const before = await versions(stored.id);

    // Trimmed before comparing: "  same  " is the same content.
    const response = await edit(ada.id, stored.id, '  same  ', null);

    expect(response.status).toBe(200);
    expect(postResponse.parse(response.body).data.editedAt).toBeNull();
    const after = await versions(stored.id);
    expect(after.editedAt).toBeNull();
    expect(after.updatedAt).not.toBe(before.updatedAt);
  });

  it('refuses a save from a stale version with 409 EDIT_CONFLICT, even with identical content', async () => {
    const ada = await createUser();
    const stored = await createPost(ada.id, { content: 'v1' });
    // Tab A saves; tab B still holds the version it loaded (never edited: null).
    const saved = postResponse.parse((await edit(ada.id, stored.id, 'from tab A', null)).body);

    for (const content of ['from tab B', 'from tab A']) {
      const stale = await edit(ada.id, stored.id, content, null);
      expect(stale.status).toBe(409);
      expect(errorCode(stale.body)).toBe('EDIT_CONFLICT');
    }
    // Tab A's edit is intact.
    expect((await versions(stored.id)).editedAt).toBe(saved.data.editedAt);
    const [row] = await db.select({ content: posts.content }).from(posts);
    expect(row?.content).toBe('from tab A');
  });

  it("answers 404 for someone else's post, and leaves it alone", async () => {
    const ada = await createUser();
    const grace = await createUser();
    const stored = await createPost(ada.id, { content: "Ada's" });

    const response = await edit(grace.id, stored.id, 'hijacked', null);

    expect(response.status).toBe(404);
    const [row] = await db.select({ content: posts.content }).from(posts);
    expect(row?.content).toBe("Ada's");
  });

  it('answers 404 for an unknown or malformed id', async () => {
    const ada = await createUser();
    expect((await edit(ada.id, UNKNOWN_ID, 'x', null)).status).toBe(404);
    expect((await edit(ada.id, 'nope', 'x', null)).status).toBe(404);
  });

  it('allows 30 edits per 15 minutes, then answers 429', async () => {
    const ada = await createUser();
    const stored = await createPost(ada.id, { content: 'v0' });
    let version: string | null = null;
    for (let i = 1; i <= 30; i += 1) {
      const response = await edit(ada.id, stored.id, `v${i}`, version);
      expect(response.status).toBe(200);
      version = postResponse.parse(response.body).data.editedAt;
    }

    expect((await edit(ada.id, stored.id, 'v31', version)).status).toBe(429);
  });
});

describe('DELETE /posts/:id', () => {
  async function remove(userId: string, id: string) {
    return request(app)
      .delete(`/api/v1/posts/${id}`)
      .set('Authorization', await bearer(userId));
  }

  it('deletes the post with its likes and comments, and lowers post_count', async () => {
    const ada = await createUser();
    const grace = await createUser();
    const stored = await createPost(ada.id);
    await likePost(grace.id, stored.id);
    await createComment(stored.id, grace.id);
    expect((await userCounts(ada.id))?.postCount).toBe(1);

    const response = await remove(ada.id, stored.id);

    expect(response.status).toBe(204);
    expect(await db.select().from(posts)).toHaveLength(0);
    expect(await db.select().from(postLikes)).toHaveLength(0);
    expect(await db.select().from(comments)).toHaveLength(0);
    expect((await userCounts(ada.id))?.postCount).toBe(0);
    // A second delete finds nothing.
    expect((await remove(ada.id, stored.id)).status).toBe(404);
  });

  it("answers 404 for someone else's post, and keeps it", async () => {
    const ada = await createUser();
    const grace = await createUser();
    const stored = await createPost(ada.id);

    expect((await remove(grace.id, stored.id)).status).toBe(404);
    expect(await db.select().from(posts)).toHaveLength(1);
  });
});

describe('post lists', () => {
  async function page(path: string) {
    const response = await request(app).get(path);
    expect(response.status, path).toBe(200);
    return listResponse.parse(response.body);
  }

  /** Every page of a list, following nextCursor. */
  async function allPages(path: string, limit: number): Promise<Post[][]> {
    const pages: Post[][] = [];
    let cursor: string | null = null;
    do {
      const query: string = `limit=${limit}${cursor ? `&cursor=${cursor}` : ''}`;
      const body = await page(`${path}?${query}`);
      pages.push(body.data);
      cursor = body.meta.nextCursor;
    } while (cursor !== null);
    return pages;
  }

  it('lists the latest posts from everyone, newest first, 20 by default', async () => {
    const ada = await createUser();
    const grace = await createUser();
    const now = Date.now();
    for (let i = 0; i < 25; i += 1) {
      await createPost(i % 2 ? ada.id : grace.id, {
        content: `post ${i}`,
        createdAt: new Date(now - i * 60_000),
      });
    }

    const body = await page('/api/v1/posts');

    expect(body.data.map((post) => post.content)).toEqual(
      Array.from({ length: 20 }, (_, i) => `post ${i}`),
    );
    expect(body.meta.nextCursor).not.toBeNull();
  });

  it('pages through posts that share one created_at without gaps or repeats', async () => {
    const ada = await createUser();
    const createdAt = new Date('2026-12-19T09:30:00.123Z');
    const ids: string[] = [];
    for (let i = 0; i < 7; i += 1) ids.push((await createPost(ada.id, { createdAt })).id);
    // Equal times: the id decides the order (descending).
    const expected = [...ids].sort().reverse();

    const pages = await allPages('/api/v1/posts', 2);

    expect(pages.map((p) => p.length)).toEqual([2, 2, 2, 1]);
    expect(pages.flat().map((post) => post.id)).toEqual(expected);
  });

  it('ends with nextCursor null when the last page is exactly full', async () => {
    const ada = await createUser();
    for (let i = 0; i < 4; i += 1) await createPost(ada.id);

    const pages = await allPages('/api/v1/posts', 2);

    expect(pages.map((p) => p.length)).toEqual([2, 2]);
  });

  it('accepts limit 1 to 50 and refuses anything else', async () => {
    await createPost((await createUser()).id);
    expect((await page('/api/v1/posts?limit=50')).data).toHaveLength(1);
    expect((await page('/api/v1/posts?limit=1')).data).toHaveLength(1);

    for (const query of ['limit=0', 'limit=51', 'limit=abc', 'limit=1&limit=2', 'limit=']) {
      const response = await request(app).get(`/api/v1/posts?${query}`);
      expect(response.status, query).toBe(400);
      expect(errorCode(response.body)).toBe('VALIDATION_ERROR');
    }
  });

  it('refuses a malformed cursor with 400', async () => {
    const good = encodeCursor({ createdAt: '2026-12-19T09:30:00.123Z', id: UNKNOWN_ID });
    const wrongDate = encodeCursor({ createdAt: '2026-12-19', id: UNKNOWN_ID });
    const wrongId = encodeCursor({ createdAt: '2026-12-19T09:30:00.123Z', id: 'x' });

    expect((await request(app).get(`/api/v1/posts?cursor=${good}`)).status).toBe(200);
    // One character changed (whichever it is), so the cursor is no longer one we issued.
    const tampered = `${good.slice(0, -1)}${good.endsWith('A') ? 'B' : 'A'}`;
    // A real instant in JavaScript, but Postgres has no year 0 and used to answer with a 500.
    const yearZero = encodeCursor({ createdAt: '0000-01-01T00:00:00.000Z', id: UNKNOWN_ID });
    for (const cursor of ['nope!', tampered, wrongDate, wrongId, yearZero, '']) {
      const response = await request(app).get(`/api/v1/posts?cursor=${cursor}`);
      expect(response.status, cursor).toBe(400);
    }
  });

  it("lists one author's posts only, for any capitalisation of the username", async () => {
    const ada = await createUser({ username: 'ada', name: 'Ada Lovelace' });
    const grace = await createUser({ username: 'grace' });
    await createPost(ada.id, { content: "Ada's" });
    await createPost(grace.id, { content: "Grace's" });

    const body = await page('/api/v1/users/ADA/posts');

    expect(body.data).toHaveLength(1);
    expect(body.data[0]).toMatchObject({
      content: "Ada's",
      author: { username: 'ada', name: 'Ada Lovelace', avatarUrl: null },
    });
    expect(body.meta.nextCursor).toBeNull();
  });

  it("lists an author's posts newest first, whatever order they were stored in", async () => {
    const ada = await createUser({ username: 'ada' });
    for (const day of [2, 3, 1]) {
      const createdAt = new Date(Date.UTC(2026, 11, day));
      await createPost(ada.id, { content: `day ${day}`, createdAt });
    }

    const pages = await allPages('/api/v1/users/ada/posts', 2);

    expect(pages.flat().map((post) => post.content)).toEqual(['day 3', 'day 2', 'day 1']);
  });

  it('pages through an author without gaps or repeats', async () => {
    const ada = await createUser({ username: 'ada' });
    const createdAt = new Date('2026-12-19T09:30:00.123Z');
    for (let i = 0; i < 5; i += 1) await createPost(ada.id, { createdAt });
    await createPost((await createUser()).id, { createdAt });

    const pages = await allPages('/api/v1/users/ada/posts', 2);

    const ids = pages.flat().map((post) => post.id);
    expect(ids).toHaveLength(5);
    expect(new Set(ids).size).toBe(5);
  });

  it('answers an empty list for a user without posts, and 404 for an unknown user', async () => {
    await createUser({ username: 'ada' });

    expect(await page('/api/v1/users/ada/posts')).toMatchObject({
      data: [],
      meta: { nextCursor: null },
    });
    expect((await request(app).get('/api/v1/users/nobody-here/posts')).status).toBe(404);
    expect((await request(app).get('/api/v1/users/x/posts')).status).toBe(404);
  });

  it('keeps millisecond precision in createdAt, so the cursor is exact', async () => {
    const ada = await createUser();
    const createdAt = new Date('2026-12-19T09:30:00.999Z');
    await createPost(ada.id, { createdAt });
    const [row] = await db
      .execute<{ ms: string }>(
        sql`select to_char(created_at at time zone 'UTC', 'MS') as ms from posts`,
      )
      .then((result) => result.rows);

    expect(row?.ms).toBe('999');
    expect((await page('/api/v1/posts')).data[0]?.createdAt).toBe(createdAt.toISOString());
  });
});
