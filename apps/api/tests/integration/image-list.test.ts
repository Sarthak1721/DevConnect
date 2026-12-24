import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../../src/db/client';
import { findCounterDrift } from '../../src/db/counter-drift';
import { posts, unattachedImages, users } from '../../src/db/schema';
import { emptyAllTables } from '../../src/db/seed/wipe';
import {
  claimImage,
  completeImage,
  forgetImages,
  reserveImage,
  takeDueImages,
} from '../../src/modules/images/images.repository';
import { expectDbError, resetDatabase } from '../helpers/db';
import { createPost, createUser, likePost } from '../helpers/factories';

// The list of unattached images (migration 0008, docs/adr/0026): its SQL, constraints and triggers.
beforeEach(resetDatabase);

const imageFields = (publicId = `test/posts/${randomUUID()}`) => ({
  imageUrl: `https://res.cloudinary.com/demo/image/upload/v1/${publicId}.jpg`,
  imagePublicId: publicId,
  imageWidth: 1600,
  imageHeight: 900,
});

const listed = () =>
  db
    .select({
      publicId: unattachedImages.publicId,
      ownerId: unattachedImages.ownerId,
      storedAt: unattachedImages.storedAt,
      due: sql<boolean>`${unattachedImages.deleteAfter} <= now()`,
    })
    .from(unattachedImages);

/** An uploaded image that waits for its post. */
async function waitingImage(ownerId: string): Promise<string> {
  const publicId = `test/posts/${randomUUID()}`;
  const id = await reserveImage(publicId, ownerId);
  await completeImage(id, { url: `https://example.com/${publicId}.jpg`, width: 10, height: 10 });
  return id;
}

const claim = (id: string, ownerId: string) => db.transaction((tx) => claimImage(tx, id, ownerId));

describe('claiming an uploaded image', () => {
  it('works once, for its owner only', async () => {
    const [owner, stranger] = [await createUser(), await createUser()];
    const id = await waitingImage(owner.id);

    expect(await claim(id, stranger.id)).toBeUndefined();
    expect(await claim(id, owner.id)).toMatchObject({ width: 10, height: 10 });
    expect(await claim(id, owner.id)).toBeUndefined();
  });

  it('lets exactly one of two simultaneous transactions win', async () => {
    const owner = await createUser();
    const id = await waitingImage(owner.id);

    const results = await Promise.all([claim(id, owner.id), claim(id, owner.id)]);
    expect(results.filter(Boolean)).toHaveLength(1);
  });

  it('is undone by a rollback', async () => {
    const owner = await createUser();
    const id = await waitingImage(owner.id);

    await expect(
      db.transaction(async (tx) => {
        await claimImage(tx, id, owner.id);
        throw new Error('the save was refused');
      }),
    ).rejects.toThrow('the save was refused');
    expect(await claim(id, owner.id)).toBeDefined();
  });

  it('refuses an image that is not stored yet, or expired', async () => {
    const owner = await createUser();
    const pending = await reserveImage('test/posts/pending', owner.id);
    expect(await claim(pending, owner.id)).toBeUndefined();

    const expired = await waitingImage(owner.id);
    await db
      .update(unattachedImages)
      .set({ deleteAfter: sql`now() - interval '1 second'` })
      .where(eq(unattachedImages.id, expired));
    expect(await claim(expired, owner.id)).toBeUndefined();
  });

  it('refuses an image the cleaner has taken, although its delete_after lies ahead again', async () => {
    const owner = await createUser();
    const id = await waitingImage(owner.id);
    await db.update(unattachedImages).set({ deleteAfter: sql`now()` });

    expect((await takeDueImages()).map((row) => row.id)).toEqual([id]);
    expect((await listed())[0]?.due).toBe(false);
    expect(await claim(id, owner.id)).toBeUndefined();
  });
});

describe('detaching an image', () => {
  it('lists a post image once when it is replaced, removed, or its post deleted', async () => {
    const author = await createUser();
    const [first, second, third] = [imageFields(), imageFields(), imageFields()];
    const post = await createPost(author.id, first);
    const other = await createPost(author.id, third);
    const none = {
      imageUrl: null,
      imagePublicId: null,
      imageWidth: null,
      imageHeight: null,
    };

    await db.update(posts).set(second).where(eq(posts.id, post.id));
    await db.update(posts).set(none).where(eq(posts.id, post.id));
    await db.delete(posts).where(eq(posts.id, other.id));

    const rows = await listed();
    expect(rows.map((row) => row.publicId).sort()).toEqual(
      [first, second, third].map((image) => image.imagePublicId).sort(),
    );
    // Due at once, and never attachable.
    for (const row of rows)
      expect(row).toMatchObject({ ownerId: author.id, storedAt: null, due: true });
  });

  it('lists every image of an account deleted by SQL', async () => {
    const user = await createUser({
      avatarUrl: 'https://example.com/a.jpg',
      avatarPublicId: 'test/avatars/a',
    });
    await createPost(user.id, imageFields('test/posts/a'));
    await createPost(user.id);

    await db.delete(users).where(eq(users.id, user.id));

    expect((await listed()).map((row) => row.publicId).sort()).toEqual([
      'test/avatars/a',
      'test/posts/a',
    ]);
    expect(await findCounterDrift(db)).toEqual([]);
  });

  it('lists a replaced and a removed avatar', async () => {
    const user = await createUser({
      avatarUrl: 'https://example.com/a.jpg',
      avatarPublicId: 'test/avatars/a',
    });
    const set = (avatarPublicId: string | null) =>
      db
        .update(users)
        .set({ avatarPublicId, avatarUrl: avatarPublicId && 'https://example.com/b.jpg' })
        .where(eq(users.id, user.id));
    await set('test/avatars/b');
    await set(null);
    expect((await listed()).map((row) => row.publicId).sort()).toEqual([
      'test/avatars/a',
      'test/avatars/b',
    ]);
  });

  it('does nothing for a like, a new text or a new description', async () => {
    const author = await createUser();
    const post = await createPost(author.id, imageFields());
    await likePost(author.id, post.id);
    await db
      .update(posts)
      .set({ content: 'New text', imageAlt: 'A chart' })
      .where(eq(posts.id, post.id));
    expect(await listed()).toEqual([]);
  });

  it('is done by the seeds too, whose TRUNCATE fires no trigger', async () => {
    const user = await createUser({
      avatarUrl: 'https://example.com/a.jpg',
      avatarPublicId: 'test/avatars/a',
    });
    await createPost(user.id, imageFields('test/posts/a'));
    await waitingImage(user.id);

    await db.transaction(emptyAllTables);

    expect(await db.$count(users)).toBe(0);
    expect(await listed()).toHaveLength(3);
  });
});

describe('the cleaner', () => {
  it('never hands the same image to two runs at once', async () => {
    const owner = await createUser();
    for (let i = 0; i < 12; i += 1) await waitingImage(owner.id);
    await db.update(unattachedImages).set({ deleteAfter: sql`now()` });

    const [a, b] = await Promise.all([takeDueImages(), takeDueImages()]);
    const ids = [...a, ...b].map((row) => row.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(a.length).toBeLessThanOrEqual(10);
    // Whatever two overlapping runs left (locked rows are skipped), the next one takes.
    expect(ids.length + (await takeDueImages()).length).toBe(12);

    await forgetImages(ids);
    expect(await listed()).toHaveLength(12 - ids.length);
  });
});

describe('constraints on posts', () => {
  const insert = (fields: Partial<typeof posts.$inferInsert>) => async () => {
    const author = await createUser();
    return createPost(author.id, fields);
  };

  it.each([
    [
      'an image without its size',
      { ...imageFields(), imageWidth: null },
      'posts_image_fields_together',
    ],
    ['a size of 0', { ...imageFields(), imageHeight: 0 }, 'posts_image_size_positive'],
    ['a description without an image', { imageAlt: 'A chart' }, 'posts_image_alt_needs_image'],
    ['an empty description', { ...imageFields(), imageAlt: ' ' }, 'posts_image_alt_valid'],
    ['a description of two lines', { ...imageFields(), imageAlt: 'a\nb' }, 'posts_image_alt_valid'],
    [
      'a description of 501 characters',
      { ...imageFields(), imageAlt: 'a'.repeat(501) },
      'posts_image_alt_valid',
    ],
    [
      'a control character',
      { ...imageFields(), imageAlt: 'a\u202Eb' },
      'posts_image_alt_characters',
    ],
  ])('refuse %s', async (_name, fields, constraint) => {
    await expectDbError(insert(fields)(), { code: '23514', constraint });
  });
});
