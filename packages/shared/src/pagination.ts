import { z } from 'zod';

/**
 * Keyset pagination, shared by every list the API serves: the post lists (Phase 6), a post's
 * comments and a comment's replies (Phase 7). One cursor format and one query schema, so a page
 * of comments works exactly like a page of posts.
 */

/** Rows per page of a list: the default, and the most a client may ask for. */
export const LIST_PAGE_SIZE = 20;
export const LIST_PAGE_MAX = 50;

/** The `meta` of a list: where the next page starts, or null on the last page. */
export const listMetaSchema = z.object({ nextCursor: z.string().nullable() });

export type ListMeta = z.infer<typeof listMetaSchema>;

// ---------------------------------------------------------------------------------------------
// Ids
// ---------------------------------------------------------------------------------------------

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * True for a UUID in the lower-case form Postgres issues and prints. Anything else can't be a
 * row's id: the API answers 404 without a query (Postgres would refuse it as a uuid with 22P02,
 * a 500), and the web app never builds a cache tag from it.
 */
export function isPossibleUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

// ---------------------------------------------------------------------------------------------
// Cursor
// ---------------------------------------------------------------------------------------------

/** The last row of a page: the next page starts strictly after it in (createdAt, id) order. */
export type KeysetCursor = { createdAt: string; id: string };

const CURSOR_MAX_LENGTH = 128;
const ISO_MILLISECONDS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/**
 * The cursor is opaque to clients: base64url (no padding) of "<createdAt>|<id>". Opaque so that
 * clients pass it back unchanged instead of building their own, and so the format can change.
 */
export function encodeCursor(cursor: KeysetCursor): string {
  return toBase64Url(`${cursor.createdAt}|${cursor.id}`);
}

/**
 * The cursor's position, or null when it isn't one we issued. Strict on purpose: exactly one
 * spelling per cursor (re-encoding must give the input back), a real instant with milliseconds,
 * and a well-formed id. A cursor goes into SQL as bound parameters only, but a strict check
 * turns a broken client into a clear 400 instead of a confusing page.
 */
export function decodeCursor(value: string): KeysetCursor | null {
  if (value.length === 0 || value.length > CURSOR_MAX_LENGTH) return null;
  const text = fromBase64Url(value);
  if (text === null || toBase64Url(text) !== value) return null;

  const parts = text.split('|');
  if (parts.length !== 2) return null;
  const [createdAt, id] = parts as [string, string];
  if (!ISO_MILLISECONDS.test(createdAt)) return null;
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime()) || date.toISOString() !== createdAt) return null;
  if (!isPossibleUuid(id)) return null;
  return { createdAt, id };
}

/**
 * Query string of every keyset-paginated list (posts, comments, replies). Express gives every
 * value as a string (or an array, for ?limit=1&limit=2, which is refused here like any other
 * non-string).
 */
export const listQuerySchema = z.object({
  cursor: z
    .string({ error: 'Use the nextCursor of the previous page.' })
    .transform((value, ctx) => {
      const cursor = decodeCursor(value);
      if (cursor === null) {
        ctx.issues.push({
          code: 'custom',
          message: 'Use the nextCursor of the previous page.',
          input: value,
        });
        return z.NEVER;
      }
      return cursor;
    })
    .optional(),
  limit: z
    .string({ error: `Use a whole number from 1 to ${LIST_PAGE_MAX}.` })
    .regex(/^\d{1,2}$/, { error: `Use a whole number from 1 to ${LIST_PAGE_MAX}.` })
    .transform(Number)
    .pipe(
      z
        .number()
        .min(1, { error: `Use a whole number from 1 to ${LIST_PAGE_MAX}.` })
        .max(LIST_PAGE_MAX, { error: `Use a whole number from 1 to ${LIST_PAGE_MAX}.` }),
    )
    .default(LIST_PAGE_SIZE),
});

export type ListQuery = z.output<typeof listQuerySchema>;

// base64url by hand: this package runs in browsers and Node alike and may use neither Buffer nor
// the DOM's btoa (see tsconfig.json). Cursors are ASCII, so one character is one byte.
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function toBase64Url(ascii: string): string {
  let out = '';
  for (let i = 0; i < ascii.length; i += 3) {
    const a = ascii.charCodeAt(i);
    const b = i + 1 < ascii.length ? ascii.charCodeAt(i + 1) : 0;
    const c = i + 2 < ascii.length ? ascii.charCodeAt(i + 2) : 0;
    const bits = (a << 16) | (b << 8) | c;
    out += ALPHABET.charAt((bits >> 18) & 63) + ALPHABET.charAt((bits >> 12) & 63);
    if (i + 1 < ascii.length) out += ALPHABET.charAt((bits >> 6) & 63);
    if (i + 2 < ascii.length) out += ALPHABET.charAt(bits & 63);
  }
  return out;
}

/** The decoded text, or null when `value` isn't base64url or doesn't decode to printable ASCII. */
function fromBase64Url(value: string): string | null {
  if (value.length % 4 === 1) return null; // no byte count leaves a single trailing character
  let out = '';
  for (let i = 0; i < value.length; i += 4) {
    const chunk = value.slice(i, i + 4);
    let bits = 0;
    for (let j = 0; j < 4; j += 1) {
      const index = j < chunk.length ? ALPHABET.indexOf(chunk.charAt(j)) : 0;
      if (index < 0) return null;
      bits = (bits << 6) | index;
    }
    const bytes = [(bits >> 16) & 255, (bits >> 8) & 255, bits & 255].slice(0, chunk.length - 1);
    for (const byte of bytes) {
      if (byte < 0x20 || byte > 0x7e) return null;
      out += String.fromCharCode(byte);
    }
  }
  return out;
}
