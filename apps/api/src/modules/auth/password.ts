import { argon2id, hash, type HashOptions, needsRehash, verify } from 'argon2';
import { randomBytes } from 'node:crypto';
import { BusyError } from '../../lib/errors';
import { LineFullError, WaitingLine } from '../../lib/waiting-line';

/**
 * Argon2id with OWASP's recommended minimum parameters (chosen in Phase 0):
 *   memoryCost 19 MiB  every guess needs 19 MiB of RAM, which is what makes GPU and ASIC
 *                      cracking expensive: they have many cores but little memory per core;
 *   timeCost 2         two passes over that memory;
 *   parallelism 1      one lane (our server handles parallelism across requests instead).
 *
 * The hash string stores its own parameters and a random 16-byte salt:
 *   $argon2id$v=19$m=19456,t=2,p=1$<salt>$<hash>
 * so changing these values later doesn't break old hashes: needsUpgrade() spots them at login.
 */
export const PASSWORD_HASH_OPTIONS = {
  type: argon2id,
  memoryCost: 19 * 1024, // in KiB
  timeCost: 2,
  parallelism: 1,
} satisfies HashOptions;

/**
 * NFKC first: the same password typed on two devices must give the same bytes (an "é" can be one
 * code point or two). The shared schema normalises too; doing it here as well means no code path
 * can hash a password differently.
 */
const normalize = (password: string) => password.normalize('NFKC');

/**
 * How many hashes run at once: raise it with the server's CPUs. A hash is pure CPU work, so on a tenth
 * of a CPU four at once finish no sooner than one after another. But four at once take all four of
 * Node's worker threads, and opening a database connection needs one: other requests then fail.
 */
const HASHES_AT_ONCE = 1;
/** Everyone after that is told to try again: a longer line would only outlast their patience. */
const MAX_WAITING = 50;

const line = new WaitingLine({ atOnce: HASHES_AT_ONCE, maxWaiting: MAX_WAITING });

/** Every hash and every check waits its turn here, whatever it's for (docs/adr/0034). */
async function inLine<T>(task: () => Promise<T>): Promise<T> {
  try {
    return await line.run(task);
  } catch (error) {
    if (!(error instanceof LineFullError)) throw error;
    throw new BusyError('DevConnect is busy right now. Please try again in a few seconds.');
  }
}

/** Without the line: for `pnpm bench:password`, which measures Argon2 itself. */
export const hashNow = (password: string): Promise<string> =>
  hash(normalize(password), PASSWORD_HASH_OPTIONS);

/** Without the line, like hashNow. Uses the stored salt and parameters, compares in constant time. */
export const verifyNow = (passwordHash: string, password: string): Promise<boolean> =>
  verify(passwordHash, normalize(password));

/** Runs on libuv's thread pool, not the event loop: other requests keep being served meanwhile. */
export function hashPassword(password: string): Promise<string> {
  return inLine(() => hashNow(password));
}

/** True if the password is the one this hash was made from. */
export function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  return inLine(() => verifyNow(passwordHash, password));
}

/** True if a stored hash was made with weaker (or just different) parameters than today's. */
export function needsUpgrade(passwordHash: string): boolean {
  return needsRehash(passwordHash, PASSWORD_HASH_OPTIONS);
}

/**
 * A hash of a random string nobody knows, made once per process.
 *
 * Login with an unknown email still runs a full Argon2 verification against it, so the response
 * takes as long as for a real account with a wrong password. Without this, "unknown email" would
 * answer in ~1 ms and "wrong password" in ~30 ms, and anyone could test which emails have accounts.
 */
let dummyHash: Promise<string> | undefined;

function getDummyHash(): Promise<string> {
  // Forgotten when it fails (a full line): otherwise every later sign-in with an unknown email would
  // fail too, and by that be told apart.
  dummyHash ??= hashPassword(randomBytes(32).toString('base64url')).catch((error: unknown) => {
    dummyHash = undefined;
    throw error;
  });
  return dummyHash;
}

/**
 * Spends the same time as verifyPassword(), and always fails. Two places in the line, one after the
 * other and never one inside the other (that would wait for itself).
 */
export async function verifyAgainstDummyHash(password: string): Promise<false> {
  await verifyPassword(await getDummyHash(), password);
  return false;
}

/** Called at startup, so the first login with an unknown email doesn't also pay for the hash. */
export function warmUpPasswordHashing(): Promise<void> {
  return getDummyHash().then(() => undefined);
}
