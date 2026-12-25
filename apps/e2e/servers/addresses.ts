/**
 * Ports of the app under test. Different from `pnpm dev` (3000, 4000) and from the integration tests' fakes
 * (4011 to 4013), so all three can run at once.
 */
export const PORTS = {
  site: 3443,
  web: 3100,
  api: 4100,
  github: 4111,
  cloudinary: 4112,
  pwnedPasswords: 4113,
} as const;

/** What the browser opens. HTTPS because our cookies are Secure, and WebKit drops those on http://localhost. */
export const SITE = `https://localhost:${PORTS.site}`;

/** Refused by the fake Pwned Passwords: long enough, but "leaked". */
export const LEAKED_PASSWORD = 'correcthorsebatterystaple';

/** Which address a request comes from. Only the stand-in for Vercel reads it, and never passes it on. */
export const ADDRESS_HEADER = 'x-test-address';
/** The API gets the request and answers, but the answer never reaches the browser. */
export const LOSE_ANSWER_HEADER = 'x-test-lose-answer';
