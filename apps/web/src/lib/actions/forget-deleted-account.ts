'use server';

import { isPossibleUsername } from '@devconnect/shared';
import { updateTag } from 'next/cache';
import { authorTag } from '@/lib/post-tags';
import { profileTag } from '@/lib/profile-tag';
import { serverFetch } from '@/lib/server/server-fetch';

/**
 * After an account was deleted: expires the cached pages that still show the person, which are their
 * profile, their posts, and every list and comment section they appear in (author:<username>).
 *
 * There's no token to check any more, so it trusts nothing but the API: only a name that belongs to
 * nobody is forgotten. Whoever calls this with other names makes us ask the API once per call, as
 * opening /u/<name> would.
 *
 * Returns false when nothing was done. If someone takes the freed name within that second, their
 * profile exists, and the old pages catch up on their own (cacheLife).
 */
export async function forgetDeletedAccount(username: unknown): Promise<boolean> {
  if (typeof username !== 'string' || !isPossibleUsername(username)) return false;
  try {
    const response = await serverFetch(`/users/${username}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    });
    if (response.status !== 404) return false;
  } catch {
    return false; // network error or timeout
  }
  updateTag(profileTag(username));
  updateTag(authorTag(username));
  return true;
}
