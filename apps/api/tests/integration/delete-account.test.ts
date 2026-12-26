import { setTimeout as sleep } from 'node:timers/promises';
import { apiErrorSchema } from '@devconnect/shared';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { db } from '../../src/db/client';
import { findCounterDrift } from '../../src/db/counter-drift';
import { githubAccounts, githubRepositories, unattachedImages, users } from '../../src/db/schema';
import * as authService from '../../src/modules/auth/auth.service';
import { imageCleaner } from '../../src/modules/images/image-cleaner';
import { reserveImage, setAvatar, takeDueImages } from '../../src/modules/images/images.repository';
import { resetDatabase, resetRedis, userCounts, waitForLock } from '../helpers/db';
import {
  accessTokenFor,
  createComment,
  createPost,
  createUser,
  follow,
  likePost,
} from '../helpers/factories';
import { FakeCloudinary } from '../helpers/fake-cloudinary';
import { WEB_ORIGIN } from '../helpers/github';
import { expectNoForgottenImages, listedImages, waitingImage } from '../helpers/images';
import {
  cookieOf,
  NEW_PASSWORD,
  oldHashOf,
  PASSWORD,
  refreshStatus,
  signIn,
} from '../helpers/session';

const app = createApp();
const cloudinary = new FakeCloudinary();
let passwordHash = '';

beforeAll(async () => {
  await cloudinary.start();
  passwordHash = await oldHashOf(PASSWORD); // cheap to check: these tests are about the database
});
afterAll(() => cloudinary.stop());
beforeEach(async () => {
  await resetDatabase();
  await resetRedis();
  cloudinary.reset();
});

const person = () => createUser({ passwordHash });

const deleteAccount = (authorization: string | null, body: object, origin = WEB_ORIGIN) => {
  const call = request(app).post('/api/v1/auth/delete-account').set('Origin', origin);
  return (authorization === null ? call : call.set('Authorization', authorization)).send(body);
};

const exists = async (id: string) =>
  (await db.select({ id: users.id }).from(users).where(eq(users.id, id))).length > 0;

/** Every table and column that still holds this id. */
async function placesOf(id: string): Promise<string[]> {
  const { rows } = await db.execute<{ place: string }>(sql`
    select format('%I.%I', table_name, column_name) as place
      from information_schema.columns
     where table_schema = 'public' and data_type = 'uuid'
  `);
  const found: string[] = [];
  for (const { place } of rows) {
    const [table = '', column = ''] = place.split('.');
    const { rows: hits } = await db.execute(
      sql`select 1 from ${sql.identifier(table)} where ${sql.identifier(column)} = ${id} limit 1`,
    );
    if (hits.length > 0) found.push(place);
  }
  return found;
}

describe('POST /api/v1/auth/delete-account', () => {
  it('deletes everything of the person at once, and corrects the counters of others', async () => {
    const [ada, bob] = [await person(), await person()];
    const [adas, bobs] = [await createPost(ada.id), await createPost(bob.id)];
    await follow(ada.id, bob.id);
    await follow(bob.id, ada.id);
    await likePost(ada.id, bobs.id);
    await likePost(bob.id, adas.id);
    const hers = await createComment(bobs.id, ada.id);
    await createComment(bobs.id, bob.id, { parentId: hers.id });
    await createComment(adas.id, bob.id);
    await db.insert(githubAccounts).values({ userId: ada.id, githubUserId: 1843, login: 'ada' });
    await db.insert(githubRepositories).values({
      userId: ada.id,
      githubRepoId: 7,
      name: 'engine',
      htmlUrl: 'https://github.com/ada/engine',
    });
    const here = await signIn(app, ada.email);
    const elsewhere = await signIn(app, ada.email);

    const response = await deleteAccount(here.authorization, { password: PASSWORD });

    expect(response.status).toBe(204);
    expect(cookieOf(response)).toBe('');
    expect(cookieOf(response, 'dc_has_session')).toBe('');
    expect(await placesOf(ada.id)).toEqual([]);
    expect(await findCounterDrift(db)).toEqual([]);
    expect(await userCounts(bob.id)).toEqual({ followerCount: 0, followingCount: 0, postCount: 1 });
    for (const { refreshToken } of [here, elsewhere]) {
      expect(await refreshStatus(app, refreshToken)).toBe(401);
    }
    // The access token is still valid for some minutes, but there is nobody behind it.
    const again = await deleteAccount(here.authorization, { password: PASSWORD });
    expect(again.status).toBe(401);
    expect(apiErrorSchema.parse(again.body).error.code).toBe('UNAUTHENTICATED');
    expect((await request(app).get(`/api/v1/users/${ada.username}`)).status).toBe(404);

    // The name and the email are free again.
    await createUser({ username: ada.username, email: ada.email });
  });

  it('refuses a wrong password at its field, and deletes nothing', async () => {
    const ada = await person();
    const { authorization, refreshToken } = await signIn(app, ada.email);
    const image = await waitingImage(cloudinary, ada.id);
    const before = await listedImages();

    const response = await deleteAccount(authorization, { password: 'not the right one' });

    expect(response.status).toBe(401);
    expect(apiErrorSchema.parse(response.body).error).toMatchObject({
      code: 'INVALID_CREDENTIALS',
      details: [{ path: 'password', message: "This isn't your current password." }],
    });
    expect(await exists(ada.id)).toBe(true);
    expect(await refreshStatus(app, refreshToken)).toBe(200);
    expect(await listedImages()).toEqual(before);
    expect(cloudinary.images.has(image.publicId)).toBe(true);
  });

  it('needs a password, an access token and our own Origin; shares its limit with the change', async () => {
    const ada = await person();
    const { authorization } = await signIn(app, ada.email);
    expect((await deleteAccount(authorization, {})).status).toBe(400);
    expect((await deleteAccount(null, { password: PASSWORD })).status).toBe(401);
    const foreign = await deleteAccount(
      authorization,
      { password: PASSWORD },
      'https://evil.example',
    );
    expect(foreign.status).toBe(403);

    for (let i = 0; i < 10; i += 1) {
      const wrong = await request(app)
        .put('/api/v1/auth/password')
        .set({ Origin: WEB_ORIGIN, Authorization: authorization })
        .send({ currentPassword: 'wrong', newPassword: NEW_PASSWORD });
      expect(wrong.status).toBe(401);
    }
    expect((await deleteAccount(authorization, { password: PASSWORD })).status).toBe(429);
    expect(await exists(ada.id)).toBe(true);
  });
});

describe('the pictures of a deleted account', () => {
  it('posted, photo and still waiting: gone. Uploading or with the cleaner: as they were', async () => {
    const [ada, bob] = [await person(), await person()];
    const posted = await waitingImage(cloudinary, ada.id);
    const authorization = `Bearer ${await accessTokenFor(ada.id)}`;
    const created = await request(app)
      .post('/api/v1/posts')
      .set('Authorization', authorization)
      .send({ content: 'With a picture', image: { uploadId: posted.id, alt: 'A picture' } });
    expect(created.status).toBe(201);

    const photo = await waitingImage(cloudinary, ada.id);
    expect(await setAvatar(ada.id, photo.id)).toBe(photo.url);

    // With the cleaner: taken once, so its time is a lease.
    const leased = await waitingImage(cloudinary, ada.id);
    await db
      .update(unattachedImages)
      .set({ deleteAfter: sql`now() - interval '1 second'` })
      .where(eq(unattachedImages.id, leased.id));
    expect(await takeDueImages()).toHaveLength(1);

    const waiting = await waitingImage(cloudinary, ada.id);
    const uploadingId = await reserveImage('dev/posts/still-uploading', ada.id);
    const bobs = await waitingImage(cloudinary, bob.id);
    const untouched = async () =>
      (await listedImages())
        .filter((row) => [leased.id, uploadingId, bobs.id].includes(row.id))
        .sort((a, b) => a.id.localeCompare(b.id));
    const before = await untouched();
    expect(before).toHaveLength(3);

    expect((await deleteAccount(authorization, { password: PASSWORD })).status).toBe(204);
    await imageCleaner.idle();

    expect(cloudinary.images.has(posted.publicId)).toBe(false);
    expect(cloudinary.images.has(photo.publicId)).toBe(false);
    expect(cloudinary.images.has(waiting.publicId)).toBe(false);
    expect(await untouched()).toEqual(before);
    expect(await listedImages()).toHaveLength(3);
    await expectNoForgottenImages(cloudinary);
  });
});

describe('deletions and other requests at the same moment', () => {
  it('two people who follow, like and answer each other can leave together (15 rounds)', async () => {
    for (let round = 0; round < 15; round += 1) {
      const pair = [await person(), await person()];
      const postIds: string[] = [];
      for (const { id } of pair) postIds.push((await createPost(id)).id);
      for (const { id } of pair) {
        for (const other of pair) if (other.id !== id) await follow(id, other.id);
        for (const postId of postIds) {
          await likePost(id, postId);
          await createComment(postId, id);
        }
      }
      const results = await Promise.all(
        pair.map(({ id }) => authService.deleteAccount(id, PASSWORD)),
      );
      expect(results.map((result) => result.outcome)).toEqual(['done', 'done']);
    }
    expect(await findCounterDrift(db)).toEqual([]);
  }, 60_000);

  it('others may like, comment and follow meanwhile (10 rounds)', async () => {
    const others = [await person(), await person(), await person()];
    const tokens = await Promise.all(others.map(({ id }) => accessTokenFor(id)));
    for (let round = 0; round < 10; round += 1) {
      const ada = await person();
      const post = await createPost(ada.id);
      for (const { id } of others) {
        await follow(ada.id, id);
        await createComment((await createPost(id)).id, ada.id);
      }
      const busy = tokens.flatMap((token) => {
        const as = (call: request.Test) => call.set('Authorization', `Bearer ${token}`);
        return [
          as(request(app).put(`/api/v1/posts/${post.id}/like`)),
          as(request(app).post(`/api/v1/posts/${post.id}/comments`)).send({ content: 'Hello' }),
          as(request(app).put(`/api/v1/users/${ada.username}/follow`)),
        ];
      });
      const [result] = await Promise.all([authService.deleteAccount(ada.id, PASSWORD), ...busy]);
      expect(result.outcome).toBe('done');
      expect(await placesOf(ada.id)).toEqual([]);
      await resetRedis();
    }
    expect(await findCounterDrift(db)).toEqual([]);
  }, 60_000);

  it('is refused when the password was changed on another device meanwhile', async () => {
    const ada = await person();
    const newHash = await oldHashOf(NEW_PASSWORD);

    let deletion: ReturnType<typeof authService.deleteAccount> | undefined;
    await db.transaction(async (tx) => {
      await tx.update(users).set({ passwordHash: newHash }).where(eq(users.id, ada.id));
      deletion = authService.deleteAccount(ada.id, PASSWORD);
      await waitForLock(); // the old password was right when it was checked
    });

    expect((await deletion)?.outcome).toBe('wrong');
    expect(await exists(ada.id)).toBe(true);
  });

  it('runs again when Postgres ends it because of a deadlock', async () => {
    const [ada, bob] = [await person(), await person()];
    await follow(ada.id, bob.id);

    let deletion: ReturnType<typeof authService.deleteAccount> | undefined;
    await db.transaction(async (tx) => {
      // We hold Bob's row, which the deletion needs for his follower count …
      await tx.update(users).set({ name: 'Bob' }).where(eq(users.id, bob.id));
      deletion = authService.deleteAccount(ada.id, PASSWORD);
      await sleep(400);
      // … and now ask for Ada's, which it holds. It has waited longer, so it notices first.
      await tx.update(users).set({ name: 'Ada' }).where(eq(users.id, ada.id));
    });

    expect((await deletion)?.outcome).toBe('done');
    expect(await exists(ada.id)).toBe(false);
    expect((await userCounts(bob.id))?.followerCount).toBe(0);
  });

  it('a right password is not refused while a sign-in upgrades the hash (15 rounds)', async () => {
    for (let round = 0; round < 15; round += 1) {
      const ada = await person();
      const [deleted] = await Promise.all([
        authService.deleteAccount(ada.id, PASSWORD),
        authService.login({ email: ada.email, password: PASSWORD }, null),
      ]);
      expect(deleted.outcome).toBe('done');
      expect(await placesOf(ada.id)).toEqual([]);
    }
  }, 60_000);
});
