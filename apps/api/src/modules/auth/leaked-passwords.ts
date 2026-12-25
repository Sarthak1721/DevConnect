import { createHash } from 'node:crypto';
import { env } from '../../config/env';
import { logger } from '../../lib/logger';

/**
 * Is this password in a known data breach? Asks Pwned Passwords (docs/adr/0034), as NIST SP 800-63B-4
 * wants when a password is chosen.
 *
 * The password never leaves the API, nor does its hash: only the first 5 of the SHA-1's 40 characters
 * do. The service answers with every leaked hash that starts like that, hundreds of them, and we look for
 * ours in the list. SHA-1 is what the service's data uses; we store passwords as Argon2id.
 *
 * If the service is down or slow, the password is let through: nobody should be unable to sign up because
 * of someone else's outage. Never logged: the password, its hash, or the five characters.
 */

const TIMEOUT_MS = 2_000;
const PREFIX_LENGTH = 5;

export const LEAKED_PASSWORD_MESSAGE =
  'This password has appeared in a data breach, so attackers try it first. Choose another one.';

export async function isLeakedPassword(password: string): Promise<boolean> {
  // The same normalisation as before hashing it (password.ts).
  const hash = createHash('sha1').update(password.normalize('NFKC')).digest('hex').toUpperCase();

  let answer: string;
  try {
    const response = await fetch(
      `${env.PWNED_PASSWORDS_URL}/range/${hash.slice(0, PREFIX_LENGTH)}`,
      {
        // Padding adds invented lines, so the answer's size doesn't tell an eavesdropper which one it is.
        headers: { 'Add-Padding': 'true', 'User-Agent': 'DevConnect' },
        redirect: 'error',
        cache: 'no-store',
        signal: AbortSignal.timeout(TIMEOUT_MS), // for the whole answer, not only its start
      },
    );
    if (!response.ok) {
      await response.body?.cancel();
      return letThrough('status', response.status);
    }
    answer = await response.text();
  } catch (error) {
    // The error itself isn't logged: it can quote the address, and with it the five characters.
    const timedOut = error instanceof Error && error.name === 'TimeoutError';
    return letThrough(timedOut ? 'timeout' : 'network');
  }

  const ours = hash.slice(PREFIX_LENGTH);
  return answer.split('\n').some((line) => {
    const [suffix, count] = line.trim().split(':');
    // Invented lines have the count 0.
    return suffix === ours && Number(count) > 0;
  });
}

function letThrough(reason: 'timeout' | 'network' | 'status', status?: number): false {
  logger.warn(
    { event: 'auth.leak_check_unavailable', reason, ...(status !== undefined && { status }) },
    'Pwned Passwords did not answer: the new password was not checked against data breaches',
  );
  return false;
}
