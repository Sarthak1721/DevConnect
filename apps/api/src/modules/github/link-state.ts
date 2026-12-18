import { z } from 'zod';
import { redis } from '../../lib/redis';
import { sha256Hex } from './pkce';

/**
 * The pending link attempts, in Redis (docs/auth.md, "Linking GitHub").
 *
 * POST /github/link stores what the callback will need, under the state it sends to GitHub:
 *   key   gh:link:<SHA-256 of the state>     (the raw state never appears in Redis)
 *   value { userId, verifier, cookieHash }   (the PKCE verifier; the binding cookie's SHA-256)
 *   TTL   600 s, the lifetime of GitHub's authorization code
 *
 * The callback takes the entry with GETDEL: reading and deleting are one atomic command, so a
 * state works once, even if two requests race with the same one.
 */

export const LINK_STATE_TTL_SECONDS = 600;

const linkStateSchema = z.object({
  userId: z.uuid(),
  verifier: z.string().min(43).max(128),
  cookieHash: z.string().regex(/^[0-9a-f]{64}$/),
});

export type LinkState = z.infer<typeof linkStateSchema>;

function keyOf(state: string): string {
  return `gh:link:${sha256Hex(state)}`;
}

/** Throws when Redis can't be reached: then the flow can't start (503). */
export async function saveLinkState(state: string, value: LinkState): Promise<void> {
  await redis.set(keyOf(state), JSON.stringify(value), {
    expiration: { type: 'EX', value: LINK_STATE_TTL_SECONDS },
  });
}

/** The entry for this state, deleted in the same command; null if unknown, expired or used. */
export async function takeLinkState(state: string): Promise<LinkState | null> {
  const raw = await redis.getDel(keyOf(state));
  if (raw === null) return null;
  try {
    const parsed = linkStateSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
