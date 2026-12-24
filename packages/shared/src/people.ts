import { z } from 'zod';

/**
 * Whoever wrote a post or a comment. avatarUrl is their own photo, else their linked GitHub
 * account's, else null (the web app then shows their initials). The default only matters while a
 * release rolls out: the new web app can briefly meet the previous API, which doesn't send it yet.
 */
export const authorSchema = z.object({
  username: z.string(),
  name: z.string(),
  avatarUrl: z.string().nullable().default(null),
});

export type Author = z.infer<typeof authorSchema>;
