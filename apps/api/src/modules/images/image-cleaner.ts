import { logger } from '../../lib/logger';
import {
  type CloudinaryClient,
  cloudinaryClientFromEnv,
  CloudinaryError,
} from './cloudinary.client';
import { CLEANER_BATCH, type DueImage, forgetImages, takeDueImages } from './images.repository';

/**
 * Deletes the images on the list whose time has come (docs/adr/0026). It runs in the background,
 * after an upload, after an image was detached, and when the server starts; no request waits for it.
 * There's no timer: a failed deletion is due again after 10 minutes, and the next kick finds it.
 */
export class ImageCleaner {
  readonly #client: CloudinaryClient | null;
  #current: Promise<void> | null = null;
  #again = false;

  constructor(client: CloudinaryClient | null) {
    this.#client = client;
  }

  /** Starts a run, or asks the current one to look once more. Returns at once and never throws. */
  kick(): void {
    // Without credentials the rows wait, with their attempts uncounted.
    if (!this.#client) return;
    if (this.#current) {
      this.#again = true;
      return;
    }
    this.#current = this.#run(this.#client)
      .catch((error: unknown) => {
        logger.error({ err: error, event: 'image.cleaner_failed' }, 'The image cleaner failed');
      })
      .finally(() => {
        this.#current = null;
        // A kick that came after the last look.
        if (this.#again) {
          this.#again = false;
          this.kick();
        }
      });
  }

  /** Resolves when nothing is running (tests). */
  async idle(): Promise<void> {
    while (this.#current) await this.#current;
  }

  async #run(client: CloudinaryClient): Promise<void> {
    for (;;) {
      this.#again = false;
      const due = await takeDueImages();
      const { gone, outage } = await deleteAll(client, due);
      await forgetImages(gone);
      // While Cloudinary is down, trying the rest of the list would only fail as well.
      if (outage || (due.length < CLEANER_BATCH && !this.#again)) return;
    }
  }
}

/** Deletes one image after another; no transaction or lock is open meanwhile. */
async function deleteAll(
  client: CloudinaryClient,
  due: DueImage[],
): Promise<{ gone: string[]; outage: boolean }> {
  const gone: string[] = [];
  for (const { id, public_id: publicId, attempts } of due) {
    try {
      await client.destroy(publicId);
      gone.push(id);
      logger.info({ event: 'image.deleted', publicId, attempts }, 'Image deleted');
    } catch (error) {
      if (!(error instanceof CloudinaryError)) throw error;
      const { status } = error;
      logger.error(
        { event: 'image.delete_failed', publicId, attempts, status },
        'Image not deleted; it will be tried again',
      );
      // Only a 400 is about this one image. Anything else (no answer, 401, 429, 500) isn't.
      if (status !== 400) return { gone, outage: true };
    }
  }
  return { gone, outage: false };
}

/** The process's own cleaner. */
export const imageCleaner = new ImageCleaner(cloudinaryClientFromEnv());
