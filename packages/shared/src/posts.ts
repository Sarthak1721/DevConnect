import { z } from 'zod';
import { requiredText } from './text';

/**
 * Posts (Phase 6): what the composer and the API accept, what the API returns, and the cursor of
 * the post lists. The database repeats the content rules as CHECKs (migrations 0001 and 0006).
 */

/** At most this many characters (code points, like Postgres's char_length). */
export const POST_MAX_LENGTH = 3000;

/** Posts per page of a list: the default, and the most a client may ask for. */
export const POST_PAGE_SIZE = 20;
export const POST_PAGE_MAX = 50;

/**
 * The invisible characters that change the direction text is displayed in: embeddings and
 * overrides (U+202A–U+202E) and isolates (U+2066–U+2069). In code they can make a line display
 * differently from what it does ("Trojan Source", CVE-2021-42574), and posts are full of code.
 * The marks U+061C, U+200E and U+200F are allowed: right-to-left text needs them, and they can't
 * reorder a run of text on their own.
 */
const BIDI_CONTROLS = /[\u202A-\u202E\u2066-\u2069]/u;

export const BIDI_CONTROLS_MESSAGE = 'Remove invisible text-direction characters.';

/** A post's text: trimmed, \r\n turned into \n, 1–3,000 code points, no bidi controls. */
export const postContentSchema = requiredText(POST_MAX_LENGTH, { multiline: true }).check((ctx) => {
  if (BIDI_CONTROLS.test(ctx.value)) {
    ctx.issues.push({ code: 'custom', message: BIDI_CONTROLS_MESSAGE, input: ctx.value });
  }
});

// ---------------------------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------------------------

/** Body of POST /posts. */
export const postCreateSchema = z.strictObject({ content: postContentSchema });

export type PostCreate = z.output<typeof postCreateSchema>;

/**
 * Body of PATCH /posts/:id. expectedEditedAt is the editedAt the editor loaded (null if the post
 * had never been edited): the save only goes through if the post is still at that version
 * (docs/adr/0020).
 */
export const postUpdateSchema = z.strictObject({
  content: postContentSchema,
  expectedEditedAt: z.iso
    .datetime({ precision: 3, error: 'Reload the post and try again.' })
    .nullable(),
});

export type PostUpdate = z.output<typeof postUpdateSchema>;

// ---------------------------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------------------------

export const postSchema = z.object({
  id: z.string(),
  author: z.object({ username: z.string(), name: z.string() }),
  content: z.string(),
  /** ISO 8601 in UTC, with milliseconds. */
  createdAt: z.string(),
  /** When the content last changed, or null if it never did. */
  editedAt: z.string().nullable(),
  likeCount: z.number(),
  commentCount: z.number(),
});

export type Post = z.infer<typeof postSchema>;

/** The `meta` of a post list: where the next page starts, or null on the last page. */
export const postListMetaSchema = z.object({ nextCursor: z.string().nullable() });

export type PostListMeta = z.infer<typeof postListMetaSchema>;

/** One page of a post list, as the web app keeps it. */
export type PostPage = { posts: Post[]; nextCursor: string | null };

// ---------------------------------------------------------------------------------------------
// Ids
// ---------------------------------------------------------------------------------------------

const POST_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * True for a UUID in the lower-case form Postgres issues and prints. Anything else can't be a
 * post: the API answers 404 without a query (Postgres would refuse it as a uuid), and the web app
 * never builds a cache tag from it.
 */
export function isPossiblePostId(value: unknown): value is string {
  return typeof value === 'string' && POST_ID_PATTERN.test(value);
}

// ---------------------------------------------------------------------------------------------
// Cursor
// ---------------------------------------------------------------------------------------------

/** The last post of a page: the next page starts strictly after it in (createdAt, id) order. */
export type PostCursor = { createdAt: string; id: string };

const CURSOR_MAX_LENGTH = 128;
const ISO_MILLISECONDS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/**
 * The cursor is opaque to clients: base64url (no padding) of "<createdAt>|<id>". Opaque so that
 * clients pass it back unchanged instead of building their own, and so the format can change.
 */
export function encodePostCursor(cursor: PostCursor): string {
  return toBase64Url(`${cursor.createdAt}|${cursor.id}`);
}

/**
 * The cursor's position, or null when it isn't one we issued. Strict on purpose: exactly one
 * spelling per cursor (re-encoding must give the input back), a real instant with milliseconds,
 * and a well-formed post id. A cursor goes into SQL as bound parameters only, but a strict check
 * turns a broken client into a clear 400 instead of a confusing page.
 */
export function decodePostCursor(value: string): PostCursor | null {
  if (value.length === 0 || value.length > CURSOR_MAX_LENGTH) return null;
  const text = fromBase64Url(value);
  if (text === null || toBase64Url(text) !== value) return null;

  const parts = text.split('|');
  if (parts.length !== 2) return null;
  const [createdAt, id] = parts as [string, string];
  if (!ISO_MILLISECONDS.test(createdAt)) return null;
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime()) || date.toISOString() !== createdAt) return null;
  if (!isPossiblePostId(id)) return null;
  return { createdAt, id };
}

/**
 * Query string of GET /posts and GET /users/:username/posts. Express gives every value as a
 * string (or an array, for ?limit=1&limit=2, which is refused here like any other non-string).
 */
export const postListQuerySchema = z.object({
  cursor: z
    .string({ error: 'Use the nextCursor of the previous page.' })
    .transform((value, ctx) => {
      const cursor = decodePostCursor(value);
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
    .string({ error: `Use a whole number from 1 to ${POST_PAGE_MAX}.` })
    .regex(/^\d{1,2}$/, { error: `Use a whole number from 1 to ${POST_PAGE_MAX}.` })
    .transform(Number)
    .pipe(
      z
        .number()
        .min(1, { error: `Use a whole number from 1 to ${POST_PAGE_MAX}.` })
        .max(POST_PAGE_MAX, { error: `Use a whole number from 1 to ${POST_PAGE_MAX}.` }),
    )
    .default(POST_PAGE_SIZE),
});

export type PostListQuery = z.output<typeof postListQuerySchema>;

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
