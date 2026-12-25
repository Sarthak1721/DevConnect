import { sql } from 'drizzle-orm';
import { allOrNothing } from '../../db/all-or-nothing';
import { db, type Transaction } from '../../db/client';
import { avatarUrlOf, iso } from '../../db/sql-helpers';

/**
 * The list of stored images that no post and no profile uses (docs/adr/0026). An image's life:
 * reserve (before the upload) -> complete (Cloudinary has it) -> claim (a post or profile uses it,
 * off the list) -> detached by a trigger (back on the list) -> taken by the cleaner -> forgotten.
 */

/** Puts an image on the list BEFORE it's uploaded: if the process dies now, it's still found. */
export async function reserveImage(publicId: string, ownerId: string): Promise<string> {
  const { rows } = await db.execute<{ id: string }>(sql`
    insert into unattached_images (public_id, owner_id, delete_after)
    values (${publicId}, ${ownerId}, now() + interval '24 hours')
    returning id
  `);
  const row = rows[0];
  if (!row) throw new Error('Inserting an unattached image returned no row');
  return row.id;
}

export type StoredImage = { url: string; width: number; height: number };
export type WaitingImage = StoredImage & { id: string; expires_at: string };

/** Records that Cloudinary has the image: from now on its owner can attach it. */
export async function completeImage(
  id: string,
  image: StoredImage,
): Promise<WaitingImage | undefined> {
  const { rows } = await db.execute<WaitingImage>(sql`
    update unattached_images
       set url = ${image.url}, width = ${image.width}, height = ${image.height}, stored_at = now()
     where id = ${id}
    returning id, url, width, height, ${iso(sql`delete_after`)} as expires_at
  `);
  return rows[0];
}

export type ClaimedImage = StoredImage & { public_id: string };

/**
 * Takes an image off the list, to be used by the post or profile that the SAME transaction writes.
 * Undefined when it's unknown, someone else's, already used or expired. Deleting the row is what
 * makes an upload usable once: of two transactions claiming it, the second waits for the first and
 * then finds nothing. If the first rolls back, the row is there again.
 *
 * `attempts = 0`: the cleaner moves delete_after ahead while it deletes an image, so an expired row
 * looks fresh again just then. Without this condition a post could get a deleted image.
 */
export async function claimImage(
  tx: Transaction,
  id: string,
  ownerId: string,
): Promise<ClaimedImage | undefined> {
  const { rows } = await tx.execute<ClaimedImage>(sql`
    delete from unattached_images
     where id = ${id}
       and owner_id = ${ownerId}
       and stored_at is not null
       and delete_after > now()
       and attempts = 0
    returning public_id, url, width, height
  `);
  return rows[0];
}

export type DueImage = { id: string; public_id: string; attempts: number };

/** How many images the cleaner takes at a time. */
export const CLEANER_BATCH = 10;

/**
 * Takes the next images to delete, by moving their time 10 minutes ahead: a lease. No lock is held
 * while Cloudinary is called, and if that fails (or the process dies) the row is due again after
 * those 10 minutes. SKIP LOCKED: two cleaners never take the same row, nor wait for each other.
 */
export async function takeDueImages(limit = CLEANER_BATCH): Promise<DueImage[]> {
  const { rows } = await db.execute<DueImage>(sql`
    with due as materialized (
      select id
        from unattached_images
       where delete_after <= now()
       order by delete_after
       limit ${limit}
         for update skip locked
    )
    update unattached_images as i
       set delete_after = now() + interval '10 minutes', attempts = i.attempts + 1
      from due
     where i.id = due.id
    returning i.id, i.public_id, i.attempts
  `);
  return rows;
}

/**
 * An account is being deleted: its uploads that no post uses are due now, not after their day. Two
 * kinds stay as they are. One whose upload is still running (no stored_at): the cleaner could finish
 * with its row first, and then nothing would remember the picture. One the cleaner has already taken
 * (attempts): moving its time would end the lease. Rounded down, because delete_after keeps
 * milliseconds, and rounding up would put it into the future.
 */
export async function expireImagesOf(tx: Transaction, ownerId: string): Promise<void> {
  await tx.execute(sql`
    update unattached_images
       set delete_after = date_trunc('milliseconds', now())
     where owner_id = ${ownerId} and stored_at is not null and attempts = 0
  `);
}

/** Removes images from the list once they're gone at Cloudinary. */
export async function forgetImages(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await db.execute(sql`delete from unattached_images where id = any(${sql.param(ids)}::uuid[])`);
}

/**
 * Makes an uploaded image the user's photo, in one transaction: claimed and used, or neither. The
 * trigger puts their previous photo on the list. Returns the photo shown, or null when the image or
 * the account is gone.
 */
export async function setAvatar(userId: string, imageId: string): Promise<string | null> {
  const url = await allOrNothing(async (tx) => {
    const image = await claimImage(tx, imageId, userId);
    if (!image) return undefined;
    const { rows } = await tx.execute(sql`
      update users
         set avatar_url = ${image.url}, avatar_public_id = ${image.public_id}, updated_at = now()
       where id = ${userId}
      returning id
    `);
    // Without the account, the image has to stay on the list: nothing uses it.
    return rows.length > 0 ? image.url : undefined;
  });
  return url ?? null;
}

/** Removes the user's own photo, if any. Undefined when the account is gone. */
export async function clearAvatar(
  userId: string,
): Promise<{ avatar_url: string | null } | undefined> {
  const { rows } = await db.execute<{ avatar_url: string | null }>(sql`
    update users as u
       set avatar_url = null, avatar_public_id = null, updated_at = now()
     where u.id = ${userId}
    returning ${avatarUrlOf(sql`u`)} as avatar_url
  `);
  return rows[0];
}
