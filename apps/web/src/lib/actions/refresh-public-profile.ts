'use server';

import { apiSuccessSchema, currentUserSchema } from '@devconnect/shared';
import { updateTag } from 'next/cache';
import { z } from 'zod';
import { profileTag } from '@/lib/profile-tag';
import { apiOrigin } from '@/lib/server/api-origin';

/**
 * Read-your-own-writes for the public profile (docs/adr/0014). The editor calls this right after a
 * successful save, so the owner sees the change on /u/<username> at once instead of the cached
 * copy.
 *
 * A Server Action is a public HTTP endpoint: anyone can call it with any argument. So it trusts
 * nothing it's given. It asks the API whose access token this is (GET /auth/me) and expires that
 * user's cache entry only: nobody can flush someone else's profile. The token is never logged and
 * no error detail is returned: the answer is just "done" or "not done".
 *
 * Returns false when the token isn't valid or the API can't be reached: the save itself has
 * already succeeded, and the cached page catches up on its own (cacheLife).
 */

// A JWT: three base64url parts joined by dots. Anything else isn't worth sending to the API.
const accessTokenSchema = z
  .string()
  .max(4096)
  .regex(/^[\w-]+\.[\w-]+\.[\w-]+$/);

export async function refreshPublicProfile(accessToken: unknown): Promise<boolean> {
  const token = accessTokenSchema.safeParse(accessToken);
  if (!token.success) return false;

  try {
    const response = await fetch(`${apiOrigin}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${token.data}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return false;
    const me = apiSuccessSchema(currentUserSchema).safeParse(await response.json());
    if (!me.success) return false;

    updateTag(profileTag(me.data.data.user.username));
    return true;
  } catch {
    return false; // network error or timeout: nothing to report beyond "not done"
  }
}
