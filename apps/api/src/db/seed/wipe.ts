import { sql } from 'drizzle-orm';
import type { Transaction } from '../client';

/**
 * Empties every table for a seed, except the list of images to delete. TRUNCATE fires no row
 * triggers, so the images that posts and profiles use are put on that list here first: otherwise
 * every seed would leave its predecessor's pictures at Cloudinary for ever (docs/adr/0026).
 *
 * users and skills are the roots; CASCADE empties every table that references them.
 * unattached_images references nothing, so it stays.
 */
export async function emptyAllTables(tx: Transaction): Promise<void> {
  await tx.execute(sql`
    insert into unattached_images (public_id, owner_id, delete_after)
    select image_public_id, author_id, date_trunc('milliseconds', now())
      from posts where image_public_id is not null
    union all
    select avatar_public_id, id, date_trunc('milliseconds', now())
      from users where avatar_public_id is not null
    on conflict (public_id) do nothing
  `);
  await tx.execute(sql`truncate users, skills cascade`);
}
