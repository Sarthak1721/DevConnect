import 'server-only';

import { VIA_HEADER } from '@devconnect/shared';

/**
 * Where server-side code (Server Components, Server Actions) reaches the Express API: directly at
 * API_ORIGIN, not through the /api rewrite, which exists for browsers. Same default as
 * next.config.ts.
 */
const apiOrigin = new URL(process.env.API_ORIGIN ?? 'http://localhost:4000').origin;

/**
 * The one way our server code calls the API: fetch() for a path below /api/v1, plus the header that
 * proves the call is ours (docs/adr/0032). The API refuses calls without it in production, and counts
 * calls with it apart from the visitors' own.
 *
 * `server-only` makes the build fail if a Client Component ever imports this: the secret must not
 * reach a browser. PROXY_SECRET isn't set locally, and then nothing is sent.
 */
export function serverFetch(path: `/${string}`, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  const secret = process.env.PROXY_SECRET;
  if (secret) headers.set(VIA_HEADER, `web:${secret}`);
  return fetch(`${apiOrigin}/api/v1${path}`, { ...init, headers });
}
