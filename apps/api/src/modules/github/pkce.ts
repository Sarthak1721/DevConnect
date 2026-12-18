import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * The random values of the GitHub link flow (docs/auth.md), and PKCE (RFC 7636).
 *
 * PKCE ties the authorization code to the server that started the flow: we keep a random
 * `code_verifier`, send GitHub only its SHA-256 (`code_challenge`, method S256), and must present
 * the verifier itself when exchanging the code. Someone who intercepts the code (a log, a referrer,
 * a malicious browser extension) can't exchange it without the verifier, which never leaves the
 * server.
 */

/** 32 random bytes, base64url: 43 URL-safe characters, 256 bits of entropy. */
export function randomUrlSafeToken(): string {
  return randomBytes(32).toString('base64url');
}

/**
 * A PKCE code verifier. RFC 7636 §4.1 asks for 43 to 128 characters from [A-Z a-z 0-9 - . _ ~];
 * base64url of 32 random bytes is exactly 43 of them (no padding), as §4.1 recommends.
 */
export function generateCodeVerifier(): string {
  return randomUrlSafeToken();
}

/** code_challenge = BASE64URL(SHA256(ASCII(code_verifier))), RFC 7636 §4.2 (method S256). */
export function codeChallengeS256(verifier: string): string {
  return createHash('sha256').update(verifier, 'ascii').digest('base64url');
}

/** Hex SHA-256: how the state (in its Redis key) and the binding cookie are stored. */
export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/**
 * Compares two hex SHA-256 hashes in constant time, so how long the comparison takes says nothing
 * about how many leading characters matched. Hashing both sides first makes the lengths equal,
 * which timingSafeEqual requires.
 */
export function hashesMatch(a: string, b: string): boolean {
  const left = Buffer.from(a, 'hex');
  const right = Buffer.from(b, 'hex');
  return left.length === 32 && right.length === 32 && timingSafeEqual(left, right);
}
