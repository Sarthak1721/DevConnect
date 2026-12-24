import {
  apiErrorSchema,
  apiSuccessSchema,
  IMAGE_GONE_MESSAGE,
  postSchema,
  type PostUpdate,
} from '@devconnect/shared';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app';
import { db } from '../../src/db/client';
import { posts, unattachedImages, users } from '../../src/db/schema';
import { imageCleaner } from '../../src/modules/images/image-cleaner';
import { resetDatabase, resetRedis } from '../helpers/db';
import { accessTokenFor, createUser, likePost } from '../helpers/factories';
import { FakeCloudinary } from '../helpers/fake-cloudinary';
import {
  expectNoForgottenImages,
  expireImages,
  listedImages,
  waitingImage,
} from '../helpers/images';

// A post's image: attach, change, describe, remove (docs/adr/0026).
const cloudinary = new FakeCloudinary();
const app = createApp();

beforeAll(() => cloudinary.start());
afterAll(() => cloudinary.stop());
beforeEach(async () => {
  cloudinary.reset();
  await Promise.all([resetDatabase(), resetRedis()]);
});
afterEach(() => expectNoForgottenImages(cloudinary));

const UNKNOWN_ID = '01953f2a-7c1e-7b40-9a11-3c5d2e8f4a10';

async function person() {
  const user = await createUser();
  return { id: user.id, token: `Bearer ${await accessTokenFor(user.id)}` };
}
type Person = Awaited<ReturnType<typeof person>>;

const create = (who: Person, image?: object) =>
  request(app)
    .post('/api/v1/posts')
    .set('Authorization', who.token)
    .send({ content: 'Look', image });

const edit = (who: Person, id: string, body: Partial<PostUpdate>) =>
  request(app)
    .patch(`/api/v1/posts/${id}`)
    .set('Authorization', who.token)
    .send({ content: 'Look', expectedEditedAt: null, ...body });

const postOf = (response: request.Response) =>
  apiSuccessSchema(postSchema).parse(response.body).data;

/** Creates a post with a new image. */
async function postWithImage(who: Person, alt?: string) {
  const image = await waitingImage(cloudinary, who.id);
  const response = await create(who, { uploadId: image.id, alt });
  expect(response.status).toBe(201);
  return { post: postOf(response), image };
}

function expectImageGone(response: request.Response) {
  expect(response.status).toBe(400);
  expect(apiErrorSchema.parse(response.body).error).toMatchObject({
    code: 'VALIDATION_ERROR',
    details: [{ path: 'image.uploadId', message: IMAGE_GONE_MESSAGE }],
  });
}

/** Waits until the cleaner has deleted exactly this image at Cloudinary. */
async function expectDeleted(publicId: string) {
  await vi.waitFor(() => expect(cloudinary.images.has(publicId)).toBe(false));
  await imageCleaner.idle();
}

describe('POST /posts with an image', () => {
  it('uses the upload, and shows it on the post', async () => {
    const ada = await person();
    const { post, image } = await postWithImage(ada, '  A terminal ');

    expect(post.image).toEqual({ url: image.url, width: 1600, height: 900, alt: 'A terminal' });
    expect(await listedImages()).toEqual([]);
    const shown = await request(app).get(`/api/v1/posts/${post.id}`);
    expect(postOf(shown)).toEqual(post);
    expect(shown.text).not.toMatch(/publicId/i);
  });

  it('works without a description', async () => {
    expect((await postWithImage(await person())).post.image?.alt).toBeNull();
  });

  it('refuses an upload that is unknown, malformed or not finished', async () => {
    const ada = await person();
    expectImageGone(await create(ada, { uploadId: UNKNOWN_ID }));
    expectImageGone(await create(ada, { uploadId: 'nope' }));
    const [unfinished] = await db
      .insert(unattachedImages)
      .values({ publicId: 'dev/posts/x', ownerId: ada.id, deleteAfter: new Date('2100-01-01') })
      .returning();
    expectImageGone(await create(ada, { uploadId: unfinished?.id }));
    expect(await db.$count(posts)).toBe(0);
  });

  it("refuses someone else's upload, which stays theirs", async () => {
    const [ada, mallory] = [await person(), await person()];
    const image = await waitingImage(cloudinary, ada.id);

    expectImageGone(await create(mallory, { uploadId: image.id }));
    expect((await create(ada, { uploadId: image.id })).status).toBe(201);
  });

  it('refuses an upload that is used, expired, or being deleted by the cleaner', async () => {
    const ada = await person();
    const { image: used } = await postWithImage(ada);
    expectImageGone(await create(ada, { uploadId: used.id }));

    const expired = await waitingImage(cloudinary, ada.id);
    await expireImages();
    expectImageGone(await create(ada, { uploadId: expired.id }));

    const touched = await waitingImage(cloudinary, ada.id);
    await db
      .update(unattachedImages)
      .set({ attempts: 1 })
      .where(eq(unattachedImages.id, touched.id));
    expectImageGone(await create(ada, { uploadId: touched.id }));
  });

  it('gives an upload to exactly one of two posts created at the same moment', async () => {
    const ada = await person();
    const image = await waitingImage(cloudinary, ada.id);

    const both = await Promise.all([
      create(ada, { uploadId: image.id }),
      create(ada, { uploadId: image.id }),
    ]);

    expect(both.map((response) => response.status).sort()).toEqual([201, 400]);
    expect(await db.$count(posts)).toBe(1);
  });

  it('answers 401 when the account is gone, and keeps the image on the list', async () => {
    const ada = await person();
    const image = await waitingImage(cloudinary, ada.id);
    await db.delete(users).where(eq(users.id, ada.id));

    expect((await create(ada, { uploadId: image.id })).status).toBe(401);
    expect(await listedImages()).toHaveLength(1);
  });
});

describe('PATCH /posts/:id and the image', () => {
  it('leaves the image alone when the request does not name it', async () => {
    const ada = await person();
    const { post } = await postWithImage(ada, 'A terminal');

    const saved = postOf(await edit(ada, post.id, { content: 'New text' }));

    expect(saved.image).toEqual(post.image);
    expect(saved.editedAt).not.toBeNull();
  });

  it('adds an image to a post without one: an edit', async () => {
    const ada = await person();
    const post = postOf(await create(ada));
    const image = await waitingImage(cloudinary, ada.id);

    const saved = postOf(await edit(ada, post.id, { image: { uploadId: image.id, alt: 'New' } }));

    expect(saved.image).toMatchObject({ url: image.url, alt: 'New' });
    expect(saved.editedAt).not.toBeNull();
  });

  it('replaces the image, and its description goes with the old one, which is deleted', async () => {
    const ada = await person();
    const { post, image: old } = await postWithImage(ada, 'The old one');
    const next = await waitingImage(cloudinary, ada.id);

    const saved = postOf(await edit(ada, post.id, { image: { uploadId: next.id } }));

    expect(saved.image).toMatchObject({ url: next.url, alt: null });
    await expectDeleted(old.publicId);
    expect([...cloudinary.images.keys()]).toEqual([next.publicId]);
  });

  it('removes the image, once', async () => {
    const ada = await person();
    const { post, image } = await postWithImage(ada, 'A terminal');

    const saved = postOf(await edit(ada, post.id, { image: null }));
    expect(saved.image).toBeNull();
    expect(saved.editedAt).not.toBeNull();
    await expectDeleted(image.publicId);

    // Nothing left to remove: a save that changes nothing isn't an edit.
    const again = await edit(ada, post.id, { image: null, expectedEditedAt: saved.editedAt });
    expect(postOf(again).editedAt).toBe(saved.editedAt);
  });

  it('changes and clears the description, and counts only a real change as an edit', async () => {
    const ada = await person();
    const { post, image } = await postWithImage(ada, 'A terminal');

    const same = postOf(await edit(ada, post.id, { image: { alt: 'A terminal' } }));
    expect(same.editedAt).toBeNull();
    const changed = postOf(await edit(ada, post.id, { image: { alt: 'Green tests' } }));
    expect(changed.image).toMatchObject({ url: image.url, alt: 'Green tests' });
    expect(changed.editedAt).not.toBeNull();
    const cleared = await edit(ada, post.id, {
      image: { alt: null },
      expectedEditedAt: changed.editedAt,
    });
    expect(postOf(cleared).image).toMatchObject({ url: image.url, alt: null });
    expect(await listedImages()).toEqual([]);
  });

  it('answers 400 for a description without an image', async () => {
    const ada = await person();
    const post = postOf(await create(ada));

    const response = await edit(ada, post.id, { image: { alt: 'Of what?' } });

    expect(response.status).toBe(400);
    expect(apiErrorSchema.parse(response.body).error.details).toEqual([
      { path: 'image.alt', message: 'This post has no image to describe.' },
    ]);
  });

  it('protects text and image together: a stale save changes neither and keeps the upload', async () => {
    const ada = await person();
    const { post, image: old } = await postWithImage(ada);
    const edited = postOf(await edit(ada, post.id, { content: 'From another tab' }));
    const next = await waitingImage(cloudinary, ada.id);
    const body = { content: 'Stale', image: { uploadId: next.id } };

    const stale = await edit(ada, post.id, body);
    expect(stale.status).toBe(409);
    expect((await edit(ada, post.id, { image: null })).status).toBe(409);
    expect(postOf(await request(app).get(`/api/v1/posts/${post.id}`))).toEqual(edited);
    expect(edited.image?.url).toBe(old.url);

    // After reloading, the same upload still works.
    const retry = await edit(ada, post.id, { ...body, expectedEditedAt: edited.editedAt });
    expect(postOf(retry).image?.url).toBe(next.url);
    await expectDeleted(old.publicId);
  });

  it("answers 404 for someone else's post, and keeps the upload", async () => {
    const [ada, mallory] = [await person(), await person()];
    const { post } = await postWithImage(ada);
    const image = await waitingImage(cloudinary, mallory.id);
    const body = { image: { uploadId: image.id } };

    expect((await edit(mallory, post.id, body)).status).toBe(404);
    expect((await edit(mallory, post.id, { image: null })).status).toBe(404);
    expect((await edit(mallory, UNKNOWN_ID, body)).status).toBe(404);
    expect((await create(mallory, body.image)).status).toBe(201);
  });

  it('answers the same PATCH twice with 200, then 409 and not "image gone"', async () => {
    const ada = await person();
    const post = postOf(await create(ada));
    const image = await waitingImage(cloudinary, ada.id);
    const body = { image: { uploadId: image.id } };

    expect((await edit(ada, post.id, body)).status).toBe(200);
    expect((await edit(ada, post.id, body)).status).toBe(409);
  });

  it('answers 400 for an unusable upload on the current version, and changes nothing', async () => {
    const ada = await person();
    const { post } = await postWithImage(ada, 'Stays');

    expectImageGone(await edit(ada, post.id, { content: 'New', image: { uploadId: UNKNOWN_ID } }));
    expect(postOf(await request(app).get(`/api/v1/posts/${post.id}`))).toEqual(post);
  });
});

describe('images whose post goes away', () => {
  it('are deleted with the post', async () => {
    const ada = await person();
    const { post, image } = await postWithImage(ada);

    const response = await request(app)
      .delete(`/api/v1/posts/${post.id}`)
      .set('Authorization', ada.token);

    expect(response.status).toBe(204);
    await expectDeleted(image.publicId);
    expect(await listedImages()).toEqual([]);
  });

  it('are listed once each when the account is deleted by SQL', async () => {
    const ada = await person();
    const images = [await postWithImage(ada), await postWithImage(ada)].map(({ image }) => image);
    await db.execute(sql`delete from users where id = ${ada.id}`);

    const listed = (await listedImages()).map((row) => row.publicId).sort();
    expect(listed).toEqual(images.map((image) => image.publicId).sort());
  });

  it('a like changes nothing on the list', async () => {
    const ada = await person();
    const { post } = await postWithImage(ada);
    await likePost(ada.id, post.id);
    expect(await listedImages()).toEqual([]);
  });
});
