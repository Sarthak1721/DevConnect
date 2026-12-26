import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { db } from '../../src/db/client';
import { posts, unattachedImages, users } from '../../src/db/schema';
import { cloudinaryClientFromEnv } from '../../src/modules/images/cloudinary.client';
import { ImageCleaner } from '../../src/modules/images/image-cleaner';
import { CLEANER_BATCH, reserveImage } from '../../src/modules/images/images.repository';
import { resetDatabase } from '../helpers/db';
import { createPost, createUser } from '../helpers/factories';
import { FakeCloudinary } from '../helpers/fake-cloudinary';
import {
  expectNoForgottenImages,
  expireImages,
  listedImages,
  waitingImage,
} from '../helpers/images';

// The cleaner (docs/adr/0026) against a fake Cloudinary.
const cloudinary = new FakeCloudinary();
const newCleaner = () => new ImageCleaner(cloudinaryClientFromEnv());

beforeAll(() => cloudinary.start());
afterAll(() => cloudinary.stop());
beforeEach(async () => {
  cloudinary.reset();
  await resetDatabase();
});
afterEach(() => expectNoForgottenImages(cloudinary));

async function clean(cleaner = newCleaner()): Promise<void> {
  cleaner.kick();
  await cleaner.idle();
}

describe('the image cleaner', () => {
  it('deletes what is due, more than one batch, and nothing else', async () => {
    const owner = await createUser();
    for (let i = 0; i < 23; i += 1) await waitingImage(cloudinary, owner.id);
    await expireImages();
    const fresh = await waitingImage(cloudinary, owner.id);

    await clean();
    expect([...cloudinary.images.keys()]).toEqual([fresh.publicId]);
    expect((await listedImages()).map((row) => row.id)).toEqual([fresh.id]);
  });

  it('forgets an image that Cloudinary does not have', async () => {
    const owner = await createUser();
    await reserveImage('dev/posts/never-arrived', owner.id);
    await expireImages();
    await clean();
    expect(await listedImages()).toEqual([]);
  });

  it('finds an image whose upload crashed before the row was completed', async () => {
    const owner = await createUser();
    await reserveImage('dev/posts/crashed', owner.id);
    cloudinary.images.set('dev/posts/crashed', Buffer.from('stored'));
    await expireImages();
    await clean();
    expect(cloudinary.images.size).toBe(0);
  });

  it('stops at an outage, waits 10 minutes, then tries again', async () => {
    const owner = await createUser();
    for (let i = 0; i < 3; i += 1) await waitingImage(cloudinary, owner.id);
    await expireImages();

    cloudinary.mode = 'server_error';
    await clean();
    expect(cloudinary.calls).toBe(1); // not one for each image
    const rows = await listedImages();
    expect(rows.map((row) => row.attempts)).toEqual([1, 1, 1]);
    for (const row of rows) {
      const minutes = (row.deleteAfter.getTime() - Date.now()) / 60_000;
      expect(minutes).toBeGreaterThan(9);
      expect(minutes).toBeLessThan(10.1);
    }

    cloudinary.mode = 'ok';
    await clean(); // too early
    expect(cloudinary.destroys).toEqual([]);
    await expireImages();
    await clean();
    expect(cloudinary.images.size).toBe(0);
    expect(await listedImages()).toEqual([]);
  });

  it('leaves the next batch alone during an outage', async () => {
    const owner = await createUser();
    for (let i = 0; i < CLEANER_BATCH + 1; i += 1) await waitingImage(cloudinary, owner.id);
    await expireImages();

    cloudinary.mode = 'server_error';
    await clean();
    expect(cloudinary.calls).toBe(1);
  });

  it('goes on with the others when Cloudinary refuses one image', async () => {
    const owner = await createUser();
    for (let i = 0; i < 4; i += 1) await waitingImage(cloudinary, owner.id);
    await expireImages();
    // Two of the four, so that at least one other comes after a refused one, in whatever order.
    const refused = [...cloudinary.images.keys()].slice(0, 2);
    for (const publicId of refused) cloudinary.undeletable.add(publicId);

    await clean();

    expect(cloudinary.calls).toBe(4);
    expect([...cloudinary.images.keys()]).toEqual(refused);
    expect((await listedImages()).map((row) => row.publicId).sort()).toEqual(refused.sort());
  });

  it('never deletes an image twice when two processes clean at once', async () => {
    const owner = await createUser();
    for (let i = 0; i < 15; i += 1) await waitingImage(cloudinary, owner.id);
    await expireImages();
    await Promise.all([clean(), clean()]);
    await clean();
    const deleted = cloudinary.destroys.map((call) => call.publicId);
    expect(deleted).toHaveLength(15);
    expect(new Set(deleted).size).toBe(15);
  });

  it('looks again when it is kicked during a run', async () => {
    const owner = await createUser();
    await waitingImage(cloudinary, owner.id);
    await expireImages();
    cloudinary.delayMs = 100;

    const cleaner = newCleaner();
    cleaner.kick();
    await new Promise((resolve) => setTimeout(resolve, 50));
    const late = await waitingImage(cloudinary, owner.id);
    await db
      .update(unattachedImages)
      .set({ deleteAfter: new Date(Date.now() - 1000) })
      .where(eq(unattachedImages.id, late.id));
    cleaner.kick();
    await cleaner.idle();
    expect(cloudinary.images.size).toBe(0);
  });

  it('deletes all images of an account deleted by SQL', async () => {
    const user = await createUser({
      avatarUrl: 'https://res.cloudinary.com/integration-tests/image/upload/v1/dev/avatars/a.jpg',
      avatarPublicId: 'dev/avatars/a',
    });
    await createPost(user.id, {
      imageUrl: 'https://res.cloudinary.com/integration-tests/image/upload/v1/dev/posts/p.jpg',
      imagePublicId: 'dev/posts/p',
      imageWidth: 10,
      imageHeight: 10,
    });
    cloudinary.images.set('dev/avatars/a', Buffer.from('a')).set('dev/posts/p', Buffer.from('p'));

    await db.delete(users).where(eq(users.id, user.id));
    expect(await db.$count(posts)).toBe(0);
    await clean();
    expect(cloudinary.images.size).toBe(0);
  });

  it('does nothing without credentials', async () => {
    const owner = await createUser();
    await waitingImage(cloudinary, owner.id);
    await expireImages();
    await clean(new ImageCleaner(null));
    expect((await listedImages())[0]?.attempts).toBe(0);
  });
});
