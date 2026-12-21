import 'server-only';

import { apiSuccessSchema, currentUserSchema } from '@devconnect/shared';
import { z } from 'zod';
import { apiOrigin } from './api-origin';

/**
 * Shared by the Server Actions that take the caller's access token (docs/auth.md). A Server
 * Action is a public HTTP endpoint, so they trust nothing they're given: the token's shape is
 * checked here, and the API says whose token it is.
 */

// A JWT: three base64url parts joined by dots. Anything else isn't worth sending to the API.
const accessTokenSchema = z
  .string()
  .max(4096)
  .regex(/^[\w-]+\.[\w-]+\.[\w-]+$/);

/**
 * The username of the token's owner (GET /auth/me, 10 s timeout), or null when the token isn't
 * valid or the API can't be reached. The token is never logged, and no error detail leaves here.
 */
export async function usernameOfToken(accessToken: unknown): Promise<string | null> {
  const token = accessTokenSchema.safeParse(accessToken);
  if (!token.success) return null;

  try {
    const response = await fetch(`${apiOrigin}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${token.data}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return null;
    const me = apiSuccessSchema(currentUserSchema).safeParse(await response.json());
    return me.success ? me.data.data.user.username : null;
  } catch {
    return null; // network error or timeout: nothing to report beyond "not done"
  }
}
