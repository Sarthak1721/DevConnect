import { z } from 'zod';

/**
 * The header that proves a request came through our website (docs/adr/0032): "edge:<secret>" on the
 * browser's requests, set by Vercel (apps/web/vercel.json), and "web:<secret>" on the calls our own
 * server code makes (apps/web/src/lib/server/server-fetch.ts). Lower case, as Node.js reads headers.
 */
export const VIA_HEADER = 'x-devconnect-via';

/** How a request reached the API. "direct": without the secret, so not through the website. */
export const viaSchema = z.enum(['edge', 'web', 'direct']);

export type Via = z.infer<typeof viaSchema>;
