import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { createdAt, primaryId, timestamptz } from './columns';

/**
 * unattached_images: every image stored at Cloudinary that no post and no profile uses
 * (docs/adr/0026). The database and Cloudinary can't share a transaction, so this list is what
 * makes sure no stored image is forgotten: a row is written before the upload starts, removed by
 * the same transaction that attaches the image, and written again by a trigger (migration 0008)
 * when the image is detached. The cleaner deletes the images whose time has come.
 */
export const unattachedImages = pgTable(
  'unattached_images',
  {
    id: primaryId(),
    publicId: text('public_id').notNull(),
    // No foreign key, on purpose: deleting an account must not delete the list of its images.
    ownerId: uuid('owner_id').notNull(),
    // Known once Cloudinary has answered. A detached image leaves them empty: it's only waiting to
    // be deleted, and without stored_at nobody can attach it again.
    url: text('url'),
    width: integer('width'),
    height: integer('height'),
    storedAt: timestamptz('stored_at'),
    deleteAfter: timestamptz('delete_after').notNull(),
    // How often the cleaner has tried. Anything but 0 also means "may already be deleted".
    attempts: integer('attempts').notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('unattached_images_public_id_key').on(t.publicId),
    // The cleaner's question: which images are due?
    index('unattached_images_delete_after_idx').on(t.deleteAfter),
    check(
      'unattached_images_stored_together',
      sql`num_nulls(${t.url}, ${t.width}, ${t.height}, ${t.storedAt}) in (0, 4)`,
    ),
    check('unattached_images_url_https', sql`${t.url} ~ '^https://'`),
    check('unattached_images_attempts_non_negative', sql`${t.attempts} >= 0`),
  ],
);
