import {
  apiErrorSchema,
  apiSuccessSchema,
  type Comment,
  commentSchema,
  listMetaSchema,
} from '@devconnect/shared';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createApp } from '../../src/app';
import { db } from '../../src/db/client';
import { findCounterDrift } from '../../src/db/counter-drift';
import { comments, users } from '../../src/db/schema';
import { postCounts, resetDatabase, resetRedis } from '../helpers/db';
import { accessTokenFor, createComment, createPost, createUser } from '../helpers/factories';

const app = createApp();
const commentResponse = apiSuccessSchema(commentSchema);
const listResponse = apiSuccessSchema(z.array(commentSchema)).extend({ meta: listMetaSchema });
const UNKNOWN_ID = '01953f2a-7c1e-7b40-9a11-3c5d2e8f4a10';

beforeEach(async () => {
  await Promise.all([resetDatabase(), resetRedis()]);
});

afterEach(async () => {
  expect(await findCounterDrift(db)).toEqual([]);
});

async function bearer(userId: string): Promise<string> {
  return `Bearer ${await accessTokenFor(userId)}`;
}

async function write(userId: string, postId: string, body: object) {
  return request(app)
    .post(`/api/v1/posts/${postId}/comments`)
    .set('Authorization', await bearer(userId))
    .send(body);
}

async function remove(userId: string, id: string) {
  return request(app)
    .delete(`/api/v1/comments/${id}`)
    .set('Authorization', await bearer(userId));
}

function errorOf(body: unknown) {
  return apiErrorSchema.parse(body).error;
}

/** Every page of a list, following nextCursor. */
async function allPages(path: string, limit: number): Promise<Comment[][]> {
  const pages: Comment[][] = [];
  let cursor: string | null = null;
  do {
    const query: string = `?limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
    const response = await request(app).get(`${path}${query}`);
    expect(response.status).toBe(200);
    const parsed = listResponse.parse(response.body);
    pages.push(parsed.data);
    cursor = parsed.meta.nextCursor;
  } while (cursor !== null && pages.length < 50);
  return pages;
}

describe('POST /posts/:id/comments', () => {
  it('creates a top-level comment: 201, Location, the Comment JSON, comment_count + 1', async () => {
    const [author, ada] = [await createUser(), await createUser({ name: 'Ada' })];
    const post = await createPost(author.id);

    const response = await write(ada.id, post.id, { content: '  Nice, `code` too\r\n  ' });

    expect(response.status).toBe(201);
    const comment = commentResponse.parse(response.body).data;
    expect(response.headers.location).toBe(`/api/v1/comments/${comment.id}`);
    expect(comment).toEqual({
      id: comment.id,
      postId: post.id,
      parentId: null,
      author: { username: ada.username, name: 'Ada', avatarUrl: null },
      content: 'Nice, `code` too',
      createdAt: comment.createdAt,
      replyCount: 0,
    });
    expect(comment.createdAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    // Exactly these fields: the JSON is built field by field (toComment).
    const raw = z.object({ data: z.record(z.string(), z.unknown()) }).parse(response.body);
    expect(Object.keys(raw.data).sort()).toEqual(
      ['author', 'content', 'createdAt', 'id', 'parentId', 'postId', 'replyCount'].sort(),
    );
    expect(await postCounts(post.id)).toMatchObject({ commentCount: 1 });

    // The Location is real.
    const fetched = await request(app).get(response.headers.location ?? '');
    expect(fetched.status).toBe(200);
    expect(commentResponse.parse(fetched.body).data).toEqual(comment);
  });

  it('creates a reply to a top-level comment: comment_count + 1 again', async () => {
    const author = await createUser();
    const post = await createPost(author.id);
    const top = await createComment(post.id, author.id);

    const response = await write(author.id, post.id, { content: 'reply', parentId: top.id });

    expect(response.status).toBe(201);
    expect(commentResponse.parse(response.body).data).toMatchObject({
      parentId: top.id,
      replyCount: 0,
    });
    expect(await postCounts(post.id)).toMatchObject({ commentCount: 2 });
  });

  it('answers 400 with a parentId detail for a reply to a reply', async () => {
    const author = await createUser();
    const post = await createPost(author.id);
    const top = await createComment(post.id, author.id);
    const reply = await createComment(post.id, author.id, { parentId: top.id });

    const response = await write(author.id, post.id, { content: 'deeper', parentId: reply.id });

    expect(response.status).toBe(400);
    const error = errorOf(response.body);
    expect(error.code).toBe('VALIDATION_ERROR');
    expect(error.details).toEqual([
      { path: 'parentId', message: 'Reply to a top-level comment, not to a reply.' },
    ]);
  });

  it('answers 400 for a reply to a reply on another post (the trigger runs before the keys)', async () => {
    const author = await createUser();
    const [postA, postB] = [await createPost(author.id), await createPost(author.id)];
    const top = await createComment(postA.id, author.id);
    const reply = await createComment(postA.id, author.id, { parentId: top.id });

    const response = await write(author.id, postB.id, { content: 'x', parentId: reply.id });

    expect(response.status).toBe(400);
  });

  it('answers 404 for a parent on another post, and for an unknown parent', async () => {
    const author = await createUser();
    const [postA, postB] = [await createPost(author.id), await createPost(author.id)];
    const onA = await createComment(postA.id, author.id);

    for (const parentId of [onA.id, UNKNOWN_ID]) {
      const response = await write(author.id, postB.id, { content: 'x', parentId });
      expect(response.status, parentId).toBe(404);
      expect(errorOf(response.body).code).toBe('NOT_FOUND');
    }
    expect(await postCounts(postB.id)).toMatchObject({ commentCount: 0 });
  });

  it('answers 404 for an unknown or malformed post id', async () => {
    const ada = await createUser();
    expect((await write(ada.id, UNKNOWN_ID, { content: 'x' })).status).toBe(404);
    expect((await write(ada.id, 'nope', { content: 'x' })).status).toBe(404);
  });

  it('answers 404 when both foreign keys fail at once (unknown post and parent)', async () => {
    const author = await createUser();
    const post = await createPost(author.id);
    const top = await createComment(post.id, author.id);

    // The parent exists, but not on this (unknown) post: the post's key and the parent's
    // composite key both fail. Either is reported; both answer 404 NOT_FOUND.
    const response = await write(author.id, UNKNOWN_ID, { content: 'x', parentId: top.id });

    expect(response.status).toBe(404);
    expect(errorOf(response.body).code).toBe('NOT_FOUND');
  });

  it('answers 401 when the account was deleted while its token is still valid', async () => {
    const author = await createUser();
    const post = await createPost(author.id);
    const ada = await createUser();
    const token = await bearer(ada.id);
    await db.delete(users).where(eq(users.id, ada.id));

    const response = await request(app)
      .post(`/api/v1/posts/${post.id}/comments`)
      .set('Authorization', token)
      .send({ content: 'hello' });

    expect(response.status).toBe(401);
    expect(errorOf(response.body).code).toBe('UNAUTHENTICATED');
  });

  it('refuses invalid bodies with 400: empty, 1,001 characters, bidi, unknown fields', async () => {
    const author = await createUser();
    const post = await createPost(author.id);

    for (const body of [
      { content: '  ' },
      { content: 'x'.repeat(1001) },
      { content: 'a\u202eb' },
      { content: 'x', postId: post.id },
      { content: 'x', parentId: UNKNOWN_ID.toUpperCase() },
      {},
    ]) {
      const response = await write(author.id, post.id, body);
      expect(response.status, JSON.stringify(body).slice(0, 40)).toBe(400);
    }
    expect((await write(author.id, post.id, { content: 'x'.repeat(1000) })).status).toBe(201);
  });

  it('needs an access token', async () => {
    const author = await createUser();
    const post = await createPost(author.id);
    const response = await request(app)
      .post(`/api/v1/posts/${post.id}/comments`)
      .send({ content: 'x' });
    expect(response.status).toBe(401);
  });

  it('allows 30 comments per 15 minutes, then 429; invalid bodies cost nothing', async () => {
    const author = await createUser();
    const post = await createPost(author.id);
    for (let i = 0; i < 5; i += 1) {
      expect((await write(author.id, post.id, { content: ' ' })).status).toBe(400);
    }
    for (let i = 1; i <= 30; i += 1) {
      expect((await write(author.id, post.id, { content: `c${i}` })).status).toBe(201);
    }

    const limited = await write(author.id, post.id, { content: 'c31' });

    expect(limited.status).toBe(429);
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
  });
});

describe('GET /posts/:id/comments', () => {
  it('lists top-level comments newest first, with replyCount, and no replies', async () => {
    const author = await createUser();
    const post = await createPost(author.id);
    const older = await createComment(post.id, author.id, {
      createdAt: new Date('2026-12-20T10:00:00.000Z'),
    });
    const newer = await createComment(post.id, author.id, {
      createdAt: new Date('2026-12-21T10:00:00.000Z'),
    });
    for (let i = 0; i < 3; i += 1) {
      await createComment(post.id, author.id, { parentId: older.id });
    }

    const response = await request(app).get(`/api/v1/posts/${post.id}/comments`);

    expect(response.status).toBe(200);
    const list = listResponse.parse(response.body);
    expect(list.data.map((c) => [c.id, c.replyCount])).toEqual([
      [newer.id, 0],
      [older.id, 3],
    ]);
    expect(list.meta.nextCursor).toBeNull();
  });

  it('pages without gaps or repeats when comments share a created_at', async () => {
    const author = await createUser();
    const post = await createPost(author.id);
    const createdAt = new Date('2026-12-19T09:30:00.123Z');
    const ids: string[] = [];
    for (let i = 0; i < 7; i += 1) {
      ids.push((await createComment(post.id, author.id, { createdAt })).id);
    }

    const pages = await allPages(`/api/v1/posts/${post.id}/comments`, 2);

    expect(pages.map((page) => page.length)).toEqual([2, 2, 2, 1]);
    expect(pages.flat().map((c) => c.id)).toEqual([...ids].sort().reverse());
  });

  it('answers [] for a post without comments, 404 for an unknown or malformed post', async () => {
    const author = await createUser();
    const post = await createPost(author.id);

    const empty = await request(app).get(`/api/v1/posts/${post.id}/comments`);
    expect(listResponse.parse(empty.body).data).toEqual([]);
    expect((await request(app).get(`/api/v1/posts/${UNKNOWN_ID}/comments`)).status).toBe(404);
    expect((await request(app).get('/api/v1/posts/nope/comments')).status).toBe(404);
  });

  it('refuses a bad limit or cursor with 400', async () => {
    const author = await createUser();
    const post = await createPost(author.id);
    for (const query of ['?limit=0', '?limit=51', '?cursor=nope']) {
      const response = await request(app).get(`/api/v1/posts/${post.id}/comments${query}`);
      expect(response.status, query).toBe(400);
    }
  });
});

describe('GET /comments/:id/replies', () => {
  it('lists replies oldest first, paging without gaps when they share a created_at', async () => {
    const author = await createUser();
    const post = await createPost(author.id);
    const top = await createComment(post.id, author.id);
    const createdAt = new Date('2026-12-19T09:30:00.123Z');
    const ids: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      ids.push((await createComment(post.id, author.id, { parentId: top.id, createdAt })).id);
    }
    const last = await createComment(post.id, author.id, {
      parentId: top.id,
      createdAt: new Date('2026-12-20T00:00:00.000Z'),
    });

    const pages = await allPages(`/api/v1/comments/${top.id}/replies`, 2);

    expect(pages.map((page) => page.length)).toEqual([2, 2, 2]);
    expect(pages.flat().map((c) => c.id)).toEqual([...[...ids].sort(), last.id]);
    expect(pages.flat().every((c) => c.parentId === top.id && c.replyCount === 0)).toBe(true);
  });

  it("answers 404 for an unknown id, a reply's id, and a malformed id", async () => {
    const author = await createUser();
    const post = await createPost(author.id);
    const top = await createComment(post.id, author.id);
    const reply = await createComment(post.id, author.id, { parentId: top.id });

    for (const id of [UNKNOWN_ID, reply.id, 'nope', top.id.toUpperCase()]) {
      const response = await request(app).get(`/api/v1/comments/${id}/replies`);
      expect(response.status, id).toBe(404);
    }
  });
});

describe('GET /comments/:id', () => {
  it('returns a comment with its replyCount, and a reply with 0', async () => {
    const author = await createUser();
    const post = await createPost(author.id);
    const top = await createComment(post.id, author.id);
    const reply = await createComment(post.id, author.id, { parentId: top.id });

    const topResponse = await request(app).get(`/api/v1/comments/${top.id}`);
    expect(commentResponse.parse(topResponse.body).data).toMatchObject({ replyCount: 1 });
    const replyResponse = await request(app).get(`/api/v1/comments/${reply.id}`);
    expect(commentResponse.parse(replyResponse.body).data).toMatchObject({
      parentId: top.id,
      replyCount: 0,
    });
  });

  it('answers 404 for an unknown id, and without a query for a malformed one', async () => {
    for (const id of [UNKNOWN_ID, 'nope', UNKNOWN_ID.toUpperCase()]) {
      const response = await request(app).get(`/api/v1/comments/${id}`);
      expect(response.status, id).toBe(404);
      expect(errorOf(response.body).code).toBe('NOT_FOUND');
    }
  });
});

describe('DELETE /comments/:id', () => {
  it("deletes the caller's own comment: 204, comment_count - 1", async () => {
    const [author, ada] = [await createUser(), await createUser()];
    const post = await createPost(author.id);
    const mine = await createComment(post.id, ada.id);

    expect((await remove(ada.id, mine.id)).status).toBe(204);
    expect(await postCounts(post.id)).toMatchObject({ commentCount: 0 });
  });

  it("lets the post's author delete someone else's comment", async () => {
    const [author, ada] = [await createUser(), await createUser()];
    const post = await createPost(author.id);
    const hers = await createComment(post.id, ada.id);

    expect((await remove(author.id, hers.id)).status).toBe(204);
    expect(await db.$count(comments, eq(comments.id, hers.id))).toBe(0);
  });

  it('answers 404 to anyone else, and keeps the comment', async () => {
    const [author, ada, eve] = [await createUser(), await createUser(), await createUser()];
    const post = await createPost(author.id);
    const hers = await createComment(post.id, ada.id);

    const response = await remove(eve.id, hers.id);

    expect(response.status).toBe(404);
    expect(await db.$count(comments, eq(comments.id, hers.id))).toBe(1);
  });

  it('removes the replies with a top-level comment, and lowers the count by all of them', async () => {
    const [author, ada] = [await createUser(), await createUser()];
    const post = await createPost(author.id);
    const top = await createComment(post.id, ada.id);
    for (let i = 0; i < 4; i += 1) await createComment(post.id, author.id, { parentId: top.id });
    const other = await createComment(post.id, author.id);
    expect(await postCounts(post.id)).toMatchObject({ commentCount: 6 });

    expect((await remove(ada.id, top.id)).status).toBe(204);

    expect(await postCounts(post.id)).toMatchObject({ commentCount: 1 });
    expect(await db.$count(comments, eq(comments.postId, post.id))).toBe(1);
    expect(await db.$count(comments, eq(comments.id, other.id))).toBe(1);
  });

  it('deletes a single reply and keeps its parent', async () => {
    const author = await createUser();
    const post = await createPost(author.id);
    const top = await createComment(post.id, author.id);
    const reply = await createComment(post.id, author.id, { parentId: top.id });

    expect((await remove(author.id, reply.id)).status).toBe(204);
    expect(await postCounts(post.id)).toMatchObject({ commentCount: 1 });
  });

  it('answers 404 for an unknown or malformed id, and needs a token', async () => {
    const ada = await createUser();
    for (const id of [UNKNOWN_ID, 'nope', UNKNOWN_ID.toUpperCase()]) {
      expect((await remove(ada.id, id)).status, id).toBe(404);
    }
    expect((await request(app).delete(`/api/v1/comments/${UNKNOWN_ID}`)).status).toBe(401);
  });
});
