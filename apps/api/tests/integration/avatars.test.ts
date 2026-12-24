import {
  apiSuccessSchema,
  commentSchema,
  currentUserSchema,
  followUserSchema,
  ownProfileSchema,
  postSchema,
  publicProfileSchema,
} from '@devconnect/shared';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createApp } from '../../src/app';
import { db } from '../../src/db/client';
import { githubAccounts, users } from '../../src/db/schema';
import { resetDatabase, resetRedis } from '../helpers/db';
import {
  accessTokenFor,
  createComment,
  createPost,
  createUser,
  follow,
} from '../helpers/factories';

// Which photo is shown, everywhere a person appears (docs/adr/0027): their own, else their linked
// GitHub account's, else none.
const app = createApp();

const OWN = 'https://res.cloudinary.com/integration-tests/image/upload/v1/dev/avatars/own.jpg';
const GITHUB = 'https://avatars.githubusercontent.com/u/583231?v=4';

beforeEach(() => Promise.all([resetDatabase(), resetRedis()]));

type Photos = { own?: boolean; github?: boolean };

/** Ada with these photos, seen by Linus, whom she follows and who follows her. */
async function scene({ own = false, github = false }: Photos) {
  const ada = await createUser({
    username: 'ada',
    ...(own && { avatarUrl: OWN, avatarPublicId: 'dev/avatars/own' }),
  });
  if (github) {
    await db
      .insert(githubAccounts)
      .values({ userId: ada.id, githubUserId: 583231, login: 'octocat', avatarUrl: GITHUB });
  }
  const linus = await createUser({ username: 'linus' });
  await follow(ada.id, linus.id);
  await follow(linus.id, ada.id);
  const post = await createPost(ada.id);
  const comment = await createComment(post.id, ada.id);
  await createComment(post.id, ada.id, { parentId: comment.id });
  return { ada, linus, post, comment };
}

/** GET as `userId`, with the response's `data` checked by its schema. */
async function get<T>(path: string, schema: z.ZodType<T>, userId: string): Promise<T> {
  const response = await request(app)
    .get(`/api/v1${path}`)
    .set('Authorization', `Bearer ${await accessTokenFor(userId)}`);
  expect(response.status, path).toBe(200);
  return apiSuccessSchema(schema).parse(response.body).data;
}

/** Ada's avatarUrl in every answer that shows her. */
async function shownEverywhere({ ada, linus, post, comment }: Awaited<ReturnType<typeof scene>>) {
  const posts = z.array(postSchema);
  const comments = z.array(commentSchema);
  const people = z.array(followUserSchema);
  return {
    post: (await get(`/posts/${post.id}`, postSchema, linus.id)).author.avatarUrl,
    latest: (await get('/posts', posts, linus.id))[0]?.author.avatarUrl,
    byAuthor: (await get('/users/ada/posts', posts, linus.id))[0]?.author.avatarUrl,
    feed: (await get('/feed', posts, linus.id))[0]?.author.avatarUrl,
    comment: (await get(`/posts/${post.id}/comments`, comments, linus.id))[0]?.author.avatarUrl,
    reply: (await get(`/comments/${comment.id}/replies`, comments, linus.id))[0]?.author.avatarUrl,
    followers: (await get('/users/linus/followers', people, linus.id))[0]?.avatarUrl,
    following: (await get('/users/linus/following', people, linus.id))[0]?.avatarUrl,
    profile: (await get('/users/ada', publicProfileSchema, linus.id)).avatarUrl,
    ownProfile: (await get('/users/me/profile', ownProfileSchema, ada.id)).avatarUrl,
    signedIn: (await get('/auth/me', currentUserSchema, ada.id)).user.avatarUrl,
  };
}

describe('which photo is shown', () => {
  it.each<[string, Photos, string | null]>([
    ['nothing without a photo', {}, null],
    ["the linked GitHub account's photo", { github: true }, GITHUB],
    ['their own photo', { own: true }, OWN],
    ['their own photo before the GitHub one', { own: true, github: true }, OWN],
  ])('shows %s, in every place', async (_name, photos, expected) => {
    const shown = await shownEverywhere(await scene(photos));

    expect(new Set(Object.values(shown)), JSON.stringify(shown)).toEqual(new Set([expected]));
  });

  it("tells only the owner whether the photo is theirs, and never the photo's public id", async () => {
    const { ada, linus } = await scene({ own: true, github: true });

    expect((await get('/users/me/profile', ownProfileSchema, ada.id)).hasOwnAvatar).toBe(true);
    const seen = await request(app).get('/api/v1/users/ada');
    expect(seen.text).not.toMatch(/hasOwnAvatar|publicId/i);

    await db
      .update(users)
      .set({ avatarUrl: null, avatarPublicId: null })
      .where(eq(users.id, ada.id));
    const own = await get('/users/me/profile', ownProfileSchema, ada.id);
    expect(own).toMatchObject({ hasOwnAvatar: false, avatarUrl: GITHUB });
    expect((await get('/users/me/profile', ownProfileSchema, linus.id)).hasOwnAvatar).toBe(false);
  });

  it('answers a new post and a new comment with the photo', async () => {
    const { ada, post } = await scene({ github: true });
    const token = `Bearer ${await accessTokenFor(ada.id)}`;

    const created = await request(app)
      .post('/api/v1/posts')
      .set('Authorization', token)
      .send({ content: 'New' });
    const commented = await request(app)
      .post(`/api/v1/posts/${post.id}/comments`)
      .set('Authorization', token)
      .send({ content: 'New' });

    const author = { author: { avatarUrl: GITHUB } };
    expect(created.body).toMatchObject({ data: author });
    expect(commented.body).toMatchObject({ data: author });
  });
});
