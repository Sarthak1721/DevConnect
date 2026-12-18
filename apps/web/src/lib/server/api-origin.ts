import 'server-only';

/**
 * Where server-side code (Server Components, Server Actions) reaches the Express API: directly at
 * API_ORIGIN, not through the /api rewrite, which exists for browsers. Same default as
 * next.config.ts. `server-only` makes the build fail if a Client Component ever imports this.
 */
export const apiOrigin = new URL(process.env.API_ORIGIN ?? 'http://localhost:4000').origin;
