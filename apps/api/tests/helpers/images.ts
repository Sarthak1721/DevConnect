import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import sharp from 'sharp';
import { expect, vi } from 'vitest';
import { db } from '../../src/db/client';
import { findCounterDrift } from '../../src/db/counter-drift';
import { unattachedImages } from '../../src/db/schema';
import { imageCleaner } from '../../src/modules/images/image-cleaner';
import { uploadPlaces } from '../../src/modules/images/image-queue';
import { completeImage, reserveImage } from '../../src/modules/images/images.repository';
import type { FakeCloudinary } from './fake-cloudinary';

/** A real picture file. */
export function pictureFile(
  options: { width?: number; height?: number; format?: 'jpeg' | 'png' | 'webp' } = {},
): Promise<Buffer> {
  const { width = 64, height = 48, format = 'jpeg' } = options;
  return sharp({ create: { width, height, channels: 3, background: '#336699' } })
    .toFormat(format)
    .toBuffer();
}

export const listedImages = () => db.select().from(unattachedImages);

/** Makes every listed image due now. */
export const expireImages = () =>
  db.update(unattachedImages).set({ deleteAfter: sql`now() - interval '1 second'` });

/** An uploaded image that waits for its post, without the HTTP request. */
export async function waitingImage(cloudinary: FakeCloudinary, ownerId: string) {
  const publicId = `dev/posts/${randomUUID()}`;
  const url = `https://res.cloudinary.com/integration-tests/image/upload/v1/${publicId}.jpg`;
  const id = await reserveImage(publicId, ownerId);
  cloudinary.images.set(publicId, Buffer.from('stored'));
  await completeImage(id, { url, width: 1600, height: 900 });
  return { id, publicId, url };
}

/**
 * The rule that must hold after every test (docs/adr/0026): every image at Cloudinary is used by
 * exactly one post or profile, or it's on the list. First waits until the background work is done.
 */
export async function expectNoForgottenImages(cloudinary: FakeCloudinary): Promise<void> {
  await vi.waitFor(() => expect(uploadPlaces.taken).toBe(0), { timeout: 5_000 });
  await imageCleaner.idle();

  const { rows } = await db.execute<{ public_id: string }>(sql`
    select image_public_id as public_id from posts where image_public_id is not null
    union all select avatar_public_id from users where avatar_public_id is not null
    union all select public_id from unattached_images
  `);
  const known = rows.map((row) => row.public_id);
  expect(known.length, 'an image is known twice').toBe(new Set(known).size);
  for (const publicId of cloudinary.images.keys()) expect(known).toContain(publicId);
  expect(await findCounterDrift(db)).toEqual([]);
}
