import {
  apiErrorSchema,
  apiSuccessSchema,
  likeResultSchema,
  postStateSchema,
} from '@devconnect/shared';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createApp } from '../../src/app';
import { db } from '../../src/db/client';
import { findCounterDrift } from '../../src/db/counter-drift';
import { postLikes, users } from '../../src/db/schema';
import { postCounts, resetDatabase, resetRedis } from '../helpers/db';
import { accessTokenFor, createPost, createUser, likePost } from '../helpers/factories';

const app = createApp();
const likeResponse = apiSuccessSchema(likeResultSchema);
const statesResponse = apiSuccessSchema(z.array(postStateSchema));
const UNKNOWN_ID = '01953f2a-7c1e-7b40-9a11-3c5d2e8f4a10';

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

async function like(userId: string, postId: string) {
  return request(app)
    .put(`/api/v1/posts/${postId}/like`)
    .set('Authorization', await bearer(userId));
}

async function unlike(userId: string, postId: string) {
  return request(app)
    .delete(`/api/v1/posts/${postId}/like`)
    .set('Authorization', await bearer(userId));
}

async function likeRows(postId: string): Promise<number> {
  return db.$count(postLikes, eq(postLikes.postId, postId));
}

function errorCode(body: unknown) {
  return apiErrorSchema.parse(body).error.code;
}

describe('PUT /posts/:id/like', () => {
  it('answers 201 when it creates the like, then 200: one row, count 1', async () => {
    const [author, fan] = [await createUser(), await createUser()];
    const post = await createPost(author.id);

    const first = await like(fan.id, post.id);
    expect(first.status).toBe(201);
    expect(likeResponse.parse(first.body).data).toEqual({ liked: true, likeCount: 1 });

    const again = await like(fan.id, post.id);
    expect(again.status).toBe(200);
    expect(likeResponse.parse(again.body).data).toEqual({ liked: true, likeCount: 1 });

    expect(await likeRows(post.id)).toBe(1);
    expect(await postCounts(post.id)).toMatchObject({ likeCount: 1 });
  });

  it('returns the stored count, other people’s likes included', async () => {
    const author = await createUser();
    const post = await createPost(author.id);
    for (let i = 0; i < 3; i += 1) await likePost((await createUser()).id, post.id);

    const response = await like(author.id, post.id); // liking your own post is allowed
    const { likeCount } = likeResponse.parse(response.body).data;

    expect(likeCount).toBe(4);
    expect(await postCounts(post.id)).toMatchObject({ likeCount });
  });

  it('answers 404 for an unknown post, and for a malformed id', async () => {
    const fan = await createUser();

    for (const id of [UNKNOWN_ID, 'nope', UNKNOWN_ID.toUpperCase()]) {
      const response = await like(fan.id, id);
      expect(response.status, id).toBe(404);
      expect(errorCode(response.body)).toBe('NOT_FOUND');
    }
  });

  it('answers 401 when the account was deleted while its token is still valid', async () => {
    const [author, fan] = [await createUser(), await createUser()];
    const post = await createPost(author.id);
    const token = await bearer(fan.id);
    await db.delete(users).where(eq(users.id, fan.id));

    const response = await request(app)
      .put(`/api/v1/posts/${post.id}/like`)
      .set('Authorization', token);

    expect(response.status).toBe(401);
    expect(errorCode(response.body)).toBe('UNAUTHENTICATED');
  });

  it('needs an access token', async () => {
    const author = await createUser();
    const post = await createPost(author.id);

    expect((await request(app).put(`/api/v1/posts/${post.id}/like`)).status).toBe(401);
    expect((await request(app).delete(`/api/v1/posts/${post.id}/like`)).status).toBe(401);
  });

  it('allows 100 like changes per 15 minutes, PUT and DELETE together, then 429', async () => {
    const [author, fan] = [await createUser(), await createUser()];
    const post = await createPost(author.id);
    const token = await bearer(fan.id);

    for (let i = 0; i < 100; i += 1) {
      const path = `/api/v1/posts/${post.id}/like`;
      const sent = i % 2 === 0 ? request(app).put(path) : request(app).delete(path);
      const response = await sent.set('Authorization', token);
      expect(response.status).toBeLessThan(300);
    }
    const limited = await request(app)
      .put(`/api/v1/posts/${post.id}/like`)
      .set('Authorization', token);

    expect(limited.status).toBe(429);
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('counts no attempt for a malformed id (validation first)', async () => {
    const fan = await createUser();
    for (let i = 0; i < 101; i += 1) expect((await like(fan.id, 'nope')).status).toBe(404);

    const author = await createUser();
    const post = await createPost(author.id);
    expect((await like(fan.id, post.id)).status).toBe(201);
  });
});

describe('DELETE /posts/:id/like', () => {
  it('answers 200 with liked false, also when there was no like', async () => {
    const [author, fan] = [await createUser(), await createUser()];
    const post = await createPost(author.id);
    await likePost(fan.id, post.id);

    const first = await unlike(fan.id, post.id);
    expect(first.status).toBe(200);
    expect(likeResponse.parse(first.body).data).toEqual({ liked: false, likeCount: 0 });

    const again = await unlike(fan.id, post.id);
    expect(again.status).toBe(200);
    expect(likeResponse.parse(again.body).data).toEqual({ liked: false, likeCount: 0 });
    expect(await likeRows(post.id)).toBe(0);
  });

  it('answers 404 for an unknown post', async () => {
    const fan = await createUser();
    expect((await unlike(fan.id, UNKNOWN_ID)).status).toBe(404);
    expect((await unlike(fan.id, 'nope')).status).toBe(404);
  });
});

describe('concurrent likes', () => {
  it('20 users liking one post at the same moment: like_count 20 = count(*)', async () => {
    const author = await createUser();
    const post = await createPost(author.id);
    const fans = await Promise.all(Array.from({ length: 20 }, () => createUser()));
    const tokens = await Promise.all(fans.map((fan) => bearer(fan.id)));

    const responses = await Promise.all(
      tokens.map((token) =>
        request(app).put(`/api/v1/posts/${post.id}/like`).set('Authorization', token),
      ),
    );

    expect(responses.map((response) => response.status)).toEqual(Array(20).fill(201));
    expect(await likeRows(post.id)).toBe(20);
    expect(await postCounts(post.id)).toMatchObject({ likeCount: 20 });
    // Each answer is the count read after its own like committed; the last one read sees all 20.
    const counts = responses.map((response) => likeResponse.parse(response.body).data.likeCount);
    expect(Math.max(...counts)).toBe(20);
  });

  it('one user sending 10 PUTs at once: one row, count 1, exactly one 201', async () => {
    const [author, fan] = [await createUser(), await createUser()];
    const post = await createPost(author.id);
    const token = await bearer(fan.id);

    const responses = await Promise.all(
      Array.from({ length: 10 }, () =>
        request(app).put(`/api/v1/posts/${post.id}/like`).set('Authorization', token),
      ),
    );

    const statuses = responses.map((response) => response.status).sort();
    expect(statuses).toEqual([200, 200, 200, 200, 200, 200, 200, 200, 200, 201]);
    expect(await likeRows(post.id)).toBe(1);
    expect(await postCounts(post.id)).toMatchObject({ likeCount: 1 });
  });

  it('a like racing the post’s delete ends in 404 or success, never in drift', async () => {
    for (let round = 0; round < 5; round += 1) {
      const [author, fan] = [await createUser(), await createUser()];
      const post = await createPost(author.id);

      const [liked, deleted] = await Promise.all([
        like(fan.id, post.id),
        bearer(author.id).then((token) =>
          request(app).delete(`/api/v1/posts/${post.id}`).set('Authorization', token),
        ),
      ]);

      expect(deleted.status).toBe(204);
      expect([200, 201, 404]).toContain(liked.status);
      expect(await likeRows(post.id)).toBe(0); // the cascade took the like, if it landed
    }
  });

  it('a like and a comment between loading and saving an edit cause no 409', async () => {
    const [author, fan] = [await createUser(), await createUser()];
    const post = await createPost(author.id);
    // The editor loads the post: never edited, so its version is null.
    expect((await like(fan.id, post.id)).status).toBe(201);
    const comment = await request(app)
      .post(`/api/v1/posts/${post.id}/comments`)
      .set('Authorization', await bearer(fan.id))
      .send({ content: 'Nice!' });
    expect(comment.status).toBe(201);
    const { rows } = await db.execute<{ edited_at: string | null }>(
      sql`select edited_at from posts where id = ${post.id}`,
    );
    expect(rows[0]?.edited_at).toBeNull(); // the counter triggers never touch edited_at

    const saved = await request(app)
      .patch(`/api/v1/posts/${post.id}`)
      .set('Authorization', await bearer(author.id))
      .send({ content: 'edited', expectedEditedAt: null });

    expect(saved.status).toBe(200);
  });
});

describe('GET /users/me/post-states', () => {
  async function states(userId: string, query: string) {
    return request(app)
      .get(`/api/v1/users/me/post-states${query}`)
      .set('Authorization', await bearer(userId));
  }

  it('answers flags and live counts in the order asked, leaving unknown ids out', async () => {
    const [author, fan] = [await createUser(), await createUser()];
    const liked = await createPost(author.id);
    const other = await createPost(author.id);
    await likePost(fan.id, liked.id);
    await likePost(author.id, liked.id);
    await likePost(author.id, other.id);

    const response = await states(fan.id, `?ids=${other.id},${UNKNOWN_ID},${liked.id}`);

    expect(response.status).toBe(200);
    expect(statesResponse.parse(response.body).data).toEqual([
      { postId: other.id, liked: false, likeCount: 1, commentCount: 0 },
      { postId: liked.id, liked: true, likeCount: 2, commentCount: 0 },
    ]);
  });

  it('answers 50 ids in one request', async () => {
    const fan = await createUser();
    const ids = Array.from(
      { length: 50 },
      (_, n) => `01953f2a-7c1e-7b40-9a11-${n.toString(16).padStart(12, '0')}`,
    );
    const response = await states(fan.id, `?ids=${ids.join(',')}`);
    expect(response.status).toBe(200);
    expect(statesResponse.parse(response.body).data).toEqual([]);
  });

  it.each([
    ['no ids', ''],
    ['empty', '?ids='],
    ['a malformed id', '?ids=nope'],
    ['an upper-case id', `?ids=${UNKNOWN_ID.toUpperCase()}`],
    ['a duplicate', `?ids=${UNKNOWN_ID},${UNKNOWN_ID}`],
    ['a repeated parameter', `?ids=${UNKNOWN_ID}&ids=01953f2a-7c1e-7b40-9a11-000000000001`],
    [
      '51 ids',
      `?ids=${Array.from({ length: 51 }, (_, n) => `01953f2a-7c1e-7b40-9a11-${n.toString(16).padStart(12, '0')}`).join(',')}`,
    ],
  ])('answers 400 for %s', async (_label, query) => {
    const fan = await createUser();
    const response = await states(fan.id, query);
    expect(response.status).toBe(400);
    expect(errorCode(response.body)).toBe('VALIDATION_ERROR');
  });

  it('needs an access token', async () => {
    const response = await request(app).get(`/api/v1/users/me/post-states?ids=${UNKNOWN_ID}`);
    expect(response.status).toBe(401);
  });
});
