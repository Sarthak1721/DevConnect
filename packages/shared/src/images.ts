import { z } from 'zod';

/**
 * Images (Phase 10, docs/adr/0025): the sizes Cloudinary delivers, defined once. The API asks for
 * them when it uploads a picture, and the web app builds the same addresses from the stored one.
 *
 * The text of a transformation must match character by character. The Cloudinary account has
 * "Strict transformations" on, so it delivers only the sizes made at upload: "w_640,c_limit" would
 * be refused where "c_limit,w_640" was made.
 */
export type ImageKind = 'post' | 'avatar';

export const DELIVERED_WIDTHS = {
  post: [640, 1280],
  avatar: [96, 192],
} as const satisfies Record<ImageKind, readonly number[]>;

/** At most this many bytes per upload. */
export const IMAGE_MAX_BYTES = 4 * 1024 * 1024;

/**
 * At most this many pixels (4096 × 3072): a 12-megapixel phone photo (4032 × 3024) fits, and the
 * browser shrinks anything larger. The limit is about the API's memory (docs/adr/0025): a PNG of
 * 0.6 MB can hold 50 megapixels.
 */
export const IMAGE_MAX_PIXELS = 12_582_912;

/** The Content-Types an upload may have. */
export const IMAGE_CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

export type ImageContentType = (typeof IMAGE_CONTENT_TYPES)[number];

export const WRONG_IMAGE_TYPE_MESSAGE = 'Choose a JPEG, PNG or WebP image.';

/** For a file of the right type that can't be opened: damaged, or unusual. */
export const UNUSABLE_IMAGE_MESSAGE =
  "This image can't be used. Try another one, or save it again as a JPEG or PNG.";

/** How many bytes imageTypeOf needs to see. */
export const IMAGE_SIGNATURE_BYTES = 12;

const startsWith = (file: Uint8Array, bytes: readonly number[], offset = 0) =>
  bytes.every((byte, index) => file[offset + index] === byte);

/**
 * What a file really is, read from its first bytes. A name or a Content-Type is only what the
 * sender claims: a JPEG labelled as PNG is a JPEG.
 */
export function imageTypeOf(file: Uint8Array): ImageContentType | null {
  // JPEG: the start-of-image marker (FF D8), then the first byte of the next marker (FF).
  if (startsWith(file, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  // PNG: its 8-byte signature.
  if (startsWith(file, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  // WebP: a RIFF container, "RIFF", four bytes of length, "WEBP".
  if (startsWith(file, [0x52, 0x49, 0x46, 0x46]) && startsWith(file, [0x57, 0x45, 0x42, 0x50], 8)) {
    return 'image/webp';
  }
  return null;
}

/**
 * WebP at a stated quality, at most `width` wide: c_limit never enlarges. The quality is written
 * out because Cloudinary's docs don't say what it is otherwise.
 */
export function imageTransformation(width: number): string {
  return `c_limit,f_webp,q_80,w_${width}`;
}

const UPLOAD_PATH = '/image/upload/';

/**
 * The address of a stored picture in one of its delivered sizes. The ending matters as well: the
 * stored picture is a .jpg, but Cloudinary names the sizes it made .webp, and strict mode answers
 * 401 to the same transformation with .jpg (checked on the real account, 2026-12-24). An address
 * that isn't a Cloudinary upload is returned as it is.
 */
export function deliveredImageUrl(storedUrl: string, width: number): string {
  if (!storedUrl.includes(UPLOAD_PATH)) return storedUrl;
  return storedUrl
    .replace(UPLOAD_PATH, `${UPLOAD_PATH}${imageTransformation(width)}/`)
    .replace(/\.jpg$/, '.webp');
}

// ---------------------------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------------------------

/** POST /images: a stored picture that waits for its post. */
export const uploadedImageSchema = z.object({
  id: z.string(),
  url: z.string(),
  width: z.number(),
  height: z.number(),
  /** ISO 8601. If no post uses the picture by then, it's deleted. */
  expiresAt: z.string(),
});

export type UploadedImage = z.infer<typeof uploadedImageSchema>;

/** PUT and DELETE /users/me/avatar: the photo shown from now on (maybe the GitHub account's). */
export const avatarResultSchema = z.object({ avatarUrl: z.string().nullable() });

export type AvatarResult = z.infer<typeof avatarResultSchema>;
