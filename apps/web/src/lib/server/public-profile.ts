import 'server-only';

import { isPossibleUsername, type PublicProfile, publicProfileSchema } from '@devconnect/shared';
import { cacheLife, cacheTag } from 'next/cache';
import { z } from 'zod';
import { profileTag } from '@/lib/profile-tag';
import { apiOrigin } from './api-origin';

/**
 * A public profile for /u/<username>, cached in the remote cache (Vercel Runtime Cache in
 * production; docs/adr/0014).
 *
 * Returns null for a name that can't exist or isn't registered. Throws when the API fails, and a
 * thrown error is never cached: the page shows its error UI and the next visit tries again.
 *
 * The name is checked and lower-cased here, before the cached function: it is the cache key, so
 * "ADA" and "ada" share one entry, and junk ("../x", 300 characters) never reaches the cache or
 * the API.
 */
export async function getPublicProfile(username: string): Promise<PublicProfile | null> {
  const lower = username.toLowerCase();
  if (!isPossibleUsername(lower)) return null;
  return fetchPublicProfile(lower);
}

const responseSchema = z.object({ data: publicProfileSchema });

async function fetchPublicProfile(username: string): Promise<PublicProfile | null> {
  'use cache: remote';
  cacheTag(profileTag(username));

  // 60 s: above the API's measured cold start on Render (about 24 s), below the 300 s limit of a
  // Vercel Function on Hobby.
  const response = await fetch(`${apiOrigin}/api/v1/users/${encodeURIComponent(username)}`, {
    signal: AbortSignal.timeout(60_000),
  });

  if (response.status === 404) {
    // Remember the miss briefly: someone may register this name in a minute.
    cacheLife('minutes');
    return null;
  }
  if (!response.ok) throw new Error(`Profile request failed with HTTP ${response.status}`);

  // The owner's edits expire this entry at once (updateTag). 'frequent', not 'days' as before
  // Phase 8: the counts change through other people's follows, which expire nothing
  // (docs/adr/0021, 0023). A stale copy is still served instantly while the API wakes up.
  cacheLife('frequent');
  return responseSchema.parse(await response.json()).data;
}
