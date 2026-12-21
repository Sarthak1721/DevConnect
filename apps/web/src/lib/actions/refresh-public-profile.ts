'use server';

import { updateTag } from 'next/cache';
import { authorTag, LATEST_POSTS_TAG } from '@/lib/post-tags';
import { profileTag } from '@/lib/profile-tag';
import { usernameOfToken } from '@/lib/server/access-token';

/**
 * Read-your-own-writes for the public profile (docs/adr/0014). The editor calls this right after a
 * successful save, so the owner sees the change on /u/<username> at once instead of the cached
 * copy.
 *
 * A Server Action is a public HTTP endpoint: anyone can call it with any argument. So it trusts
 * nothing it's given. It asks the API whose access token this is (GET /auth/me) and expires that
 * user's cache entries only: nobody can flush someone else's profile. The token is never logged and
 * no error detail is returned: the answer is just "done" or "not done".
 *
 * Besides the profile, it expires everything that shows the owner's name (Phase 6): their post
 * pages and post list (author:<username>) and /explore's first page. A rename then shows
 * everywhere at once.
 *
 * Returns false when the token isn't valid or the API can't be reached: the save itself has
 * already succeeded, and the cached page catches up on its own (cacheLife).
 */
export async function refreshPublicProfile(accessToken: unknown): Promise<boolean> {
  const username = await usernameOfToken(accessToken);
  if (username === null) return false;

  updateTag(profileTag(username));
  updateTag(authorTag(username));
  updateTag(LATEST_POSTS_TAG);
  return true;
}
