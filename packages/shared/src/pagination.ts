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
/** Not the year 0000: JavaScript accepts it, but Postgres has no year 0 and would answer an error. */
const ISO_MILLISECONDS = /^(?!0000)\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/**
 * The cursor is opaque to clients: base64url (no padding) of "<createdAt>|<id>". Opaque so that
 * clients pass it back unchanged instead of building their own, and so the format can change.
 */
export function encodeCursor(cursor: KeysetCursor): string {
  return encodeCursorParts(cursor.createdAt, cursor.id);
}

/** The cursor's position, or null when it isn't one we issued (see decodeCursorParts). */
export function decodeCursor(value: string): KeysetCursor | null {
  const parts = decodeCursorParts(value, isPossibleUuid);
  return parts && { createdAt: parts.createdAt, id: parts.key };
}

/**
 * The format under every cursor: an instant, and a key that breaks ties between rows created in
 * the same millisecond. The key is the row's id in most lists, a username in the follow lists
 * (follows.ts), where user ids must not leave the API.
 */
export function encodeCursorParts(createdAt: string, key: string): string {
  return encodeCursorText([createdAt, key]);
}

export function decodeCursorParts(
  value: string,
  isKey: (key: string) => boolean,
): { createdAt: string; key: string } | null {
  const [createdAt, key] = decodeCursorText(value, 2) ?? [];
  if (createdAt === undefined || key === undefined) return null;
  return isCursorInstant(createdAt) && isKey(key) ? { createdAt, key } : null;
}

/** The parts of any cursor, joined and encoded. No part may contain a "|". */
export function encodeCursorText(parts: readonly (string | number)[]): string {
  return toBase64Url(parts.join('|'));
}

/**
 * The `count` parts of a cursor, or null when it isn't one we issued. Strict on purpose: exactly one
 * spelling per cursor (re-encoding must give the input back), and the callers check each part. A
 * cursor goes into SQL as bound parameters only, but a strict check turns a broken client into a
 * clear 400 instead of a confusing page.
 */
export function decodeCursorText(value: string, count: number): string[] | null {
  if (value.length === 0 || value.length > CURSOR_MAX_LENGTH) return null;
  const text = fromBase64Url(value);
  if (text === null || toBase64Url(text) !== value) return null;
  const parts = text.split('|');
  return parts.length === count ? parts : null;
}

/** A real instant with milliseconds, as Postgres formats it for us. */
export function isCursorInstant(value: string): boolean {
  if (!ISO_MILLISECONDS.test(value)) return false;
  const date = new Date(value);
  return !Number.isNaN(date.getTime()) && date.toISOString() === value;
}

/** Postgres's largest int: a bigger number in a made-up cursor would make the query fail. */
const MAX_INT = 2_147_483_647;

/** A whole number from 0 that fits a Postgres int, written the one normal way; else null. */
export function readCursorInt(value: string): number | null {
  if (!/^(0|[1-9]\d{0,9})$/.test(value)) return null;
  const number = Number(value);
  return number <= MAX_INT ? number : null;
}

export const CURSOR_MESSAGE = 'Use the nextCursor of the previous page.';
const LIMIT_MESSAGE = `Use a whole number from 1 to ${LIST_PAGE_MAX}.`;

/**
 * Query string of a keyset-paginated list, for the cursor that `decode` reads. Express gives every
 * value as a string (or an array, for ?limit=1&limit=2, which is refused here like any other
 * non-string).
 */
export function keysetQuerySchema<TCursor>(decode: (value: string) => TCursor | null) {
  return z.object({
    cursor: z
      .string({ error: CURSOR_MESSAGE })
      .transform((value, ctx) => {
        const cursor = decode(value);
        if (cursor === null) {
          ctx.issues.push({ code: 'custom', message: CURSOR_MESSAGE, input: value });
          return z.NEVER;
        }
        return cursor;
      })
      .optional(),
    limit: z
      .string({ error: LIMIT_MESSAGE })
      .regex(/^\d{1,2}$/, { error: LIMIT_MESSAGE })
      .transform(Number)
      .pipe(
        z.number().min(1, { error: LIMIT_MESSAGE }).max(LIST_PAGE_MAX, { error: LIMIT_MESSAGE }),
      )
      .default(LIST_PAGE_SIZE),
  });
}

/** Query string of the lists paged by (createdAt, id): posts, comments, replies. */
export const listQuerySchema = keysetQuerySchema(decodeCursor);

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
