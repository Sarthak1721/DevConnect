import { randomUUID } from 'node:crypto';
import type { ImageKind } from '@devconnect/shared';
import { env } from '../../config/env';
import { AppError } from '../../lib/errors';
import { logger } from '../../lib/logger';
import { cloudinaryClientFromEnv, CloudinaryError } from './cloudinary.client';
import { imageCleaner } from './image-cleaner';
import { processing } from './image-queue';
import * as repo from './images.repository';
import { ImageRefusedError, processImage } from './process-image';

/** What happens to an uploaded file (docs/adr/0025 and 0026), free of requests and responses. */

const cloudinary = cloudinaryClientFromEnv();

/** Throws 503 when this server has no Cloudinary account (local development). */
export function assertImageUploadAvailable(): void {
  if (!cloudinary) {
    throw new AppError(503, 'SERVICE_UNAVAILABLE', "Image upload isn't configured.");
  }
}

export type StoredUpload = {
  image: repo.WaitingImage;
  outputBytes: number;
  processMs: number;
  uploadMs: number;
};

/**
 * Checks and re-encodes a file, stores it at Cloudinary and leaves it on the list of unattached
 * images, ready for its post or profile. The row is written BEFORE the upload: whenever this stops
 * half-way, even by a crash, the list still knows the image, and the cleaner deletes it a day later.
 *
 * That's also why a failed upload keeps its row: after a timeout the image may still arrive at
 * Cloudinary, so deleting it now could find nothing and then forget it.
 */
export async function storeImage(input: {
  userId: string;
  kind: ImageKind;
  file: Buffer;
  /** Whether the client has hung up: a picture nobody waits for isn't worth the CPU. */
  clientGone: () => boolean;
}): Promise<StoredUpload> {
  assertImageUploadAvailable();
  const { userId, kind, file, clientGone } = input;

  let processMs = 0;
  const processed = await processing.run(async () => {
    if (clientGone()) throw new ImageRefusedError('client_gone', 'The client has gone.');
    const started = performance.now();
    const result = await processImage(file, kind);
    processMs = Math.round(performance.now() - started);
    return result;
  });

  // One account serves both environments. The random name reveals nobody, and can't be guessed.
  const environment = env.NODE_ENV === 'production' ? 'prod' : 'dev';
  const publicId = `${environment}/${kind === 'post' ? 'posts' : 'avatars'}/${randomUUID()}`;
  const id = await repo.reserveImage(publicId, userId);

  const uploadStarted = performance.now();
  const url = await upload(processed.data, publicId, kind);
  const uploadMs = Math.round(performance.now() - uploadStarted);

  const image = await repo.completeImage(id, {
    url,
    width: processed.width,
    height: processed.height,
  });
  if (!image) throw new Error('An unattached image disappeared during its upload');
  return { image, outputBytes: processed.data.byteLength, processMs, uploadMs };
}

async function upload(data: Buffer, publicId: string, kind: ImageKind): Promise<string> {
  if (!cloudinary) throw new Error('storeImage() checks that Cloudinary is configured');
  try {
    return await cloudinary.upload(data, publicId, kind);
  } catch (error) {
    if (!(error instanceof CloudinaryError)) throw error;
    // The status tells an outage (none, 5xx) from a refused account (401: wrong credentials, or
    // uploads switched off by Cloudinary).
    logger.error(
      { event: 'image.upload_failed', publicId, status: error.status },
      'Cloudinary did not store an image',
    );
    throw new AppError(
      503,
      'SERVICE_UNAVAILABLE',
      "Images can't be saved right now. Please try again in a moment.",
      { cause: error },
    );
  }
}

/** Makes a stored image the user's photo. Null when the account no longer exists. */
export async function setAvatar(userId: string, imageId: string): Promise<string | null> {
  return repo.setAvatar(userId, imageId);
}

/** Removes the user's own photo; undefined when the account no longer exists. */
export async function clearAvatar(userId: string) {
  return repo.clearAvatar(userId);
}

/** To call after anything that may have put an image on the list. */
export function cleanUpImages(): void {
  imageCleaner.kick();
}
