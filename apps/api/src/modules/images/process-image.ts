import type { ImageKind } from '@devconnect/shared';
import sharp from 'sharp';
import { detectImageType, isAnimatedPng } from './image-type';

/**
 * Turns an uploaded file into the picture we store: checked, upright, small enough and without any
 * metadata (docs/adr/0025). Free of HTTP. The file is untrusted, and the image libraries behind
 * sharp are written in C, so the rules are strict:
 *  - only the JPEG, PNG and WebP decoders can run at all (every other loader is blocked below);
 *  - too many pixels are refused from the header, before anything is decoded;
 *  - the output is always a new JPEG, drawn from the decoded pixels: nothing of the file survives.
 */

// For the whole process, once. Memory matters more than speed on Render's 512 MB: no cache of
// decoded pictures, and one thread per picture.
sharp.cache(false);
sharp.concurrency(1);
sharp.block({ operation: ['VipsForeignLoad'] });
sharp.unblock({
  operation: ['VipsForeignLoadJpegBuffer', 'VipsForeignLoadPngBuffer', 'VipsForeignLoadWebpBuffer'],
});

/**
 * 4096 × 3072: a 12-megapixel phone photo (4032 × 3024) fits, and the browser shrinks anything
 * larger. The limit is about memory: a PNG of 0.6 MB can hold 50 megapixels.
 */
export const MAX_INPUT_PIXELS = 12_582_912;
const TIMEOUT_SECONDS = 20;

/** A post image fits inside this square; an avatar is at most this square. */
export const POST_IMAGE_MAX_SIDE = 1600;
export const AVATAR_MAX_SIDE = 512;

/**
 * 4:4:4 keeps the colour of every pixel. JPEG's default (4:2:0) halves the colour resolution, which
 * hardly shows in a photo but blurs the coloured text of a code screenshot; no quality setting
 * brings that back (numbers in docs/adr/0025).
 */
const JPEG_OPTIONS = { quality: 88, chromaSubsampling: '4:4:4' } as const;

export type RefusalReason =
  | 'type'
  | 'too_large'
  | 'too_many_pixels'
  | 'animated'
  | 'damaged'
  | 'timeout'
  | 'busy'
  | 'body_timeout'
  | 'client_gone';

export const WRONG_TYPE_MESSAGE = 'Choose a JPEG, PNG or WebP image.';
const ANIMATED_MESSAGE = "Animated images aren't supported. Choose a still picture.";
const UNUSABLE_MESSAGE =
  "This image can't be used. Try another one, or save it again as a JPEG or PNG.";

/** A file we don't accept. The message is for the person; the reason is for the log. */
export class ImageRefusedError extends Error {
  readonly reason: RefusalReason;

  constructor(reason: RefusalReason, message: string, options: { cause?: unknown } = {}) {
    super(message, options);
    this.name = 'ImageRefusedError';
    this.reason = reason;
  }
}

/** Why sharp gave up. It has no error codes, only messages. */
export function refusalReasonOf(error: unknown): RefusalReason {
  const message = error instanceof Error ? error.message : '';
  if (message.includes('exceeds pixel limit')) return 'too_many_pixels';
  if (/timeout/i.test(message)) return 'timeout';
  return 'damaged';
}

export type ProcessedImage = { data: Buffer; width: number; height: number };

export async function processImage(file: Buffer, kind: ImageKind): Promise<ProcessedImage> {
  const type = detectImageType(file);
  if (type === null) throw new ImageRefusedError('type', WRONG_TYPE_MESSAGE);

  try {
    // failOn stays at sharp's default ('warning'), its strictest advice for untrusted files.
    const image = sharp(file, { limitInputPixels: MAX_INPUT_PIXELS });
    const metadata = await image.metadata();
    if ((metadata.pages ?? 1) > 1 || (type === 'png' && isAnimatedPng(file))) {
      throw new ImageRefusedError('animated', ANIMATED_MESSAGE);
    }

    const { data, info } = await image
      // First of all: a phone stores a photo sideways and notes the rotation in the metadata,
      // which doesn't survive.
      .autoOrient()
      .resize(targetSize(kind, metadata.autoOrient))
      // JPEG has no transparency; without this, transparent parts would turn black.
      .flatten({ background: '#ffffff' })
      .jpeg(JPEG_OPTIONS)
      .timeout({ seconds: TIMEOUT_SECONDS })
      .toBuffer({ resolveWithObject: true });
    return { data, width: info.width, height: info.height };
  } catch (error) {
    if (error instanceof ImageRefusedError) throw error;
    throw new ImageRefusedError(refusalReasonOf(error), UNUSABLE_MESSAGE, { cause: error });
  }
}

/** Never larger than the original. An avatar is a square cut from the centre. */
function targetSize(kind: ImageKind, original: { width: number; height: number }) {
  if (kind === 'post') {
    return {
      width: POST_IMAGE_MAX_SIDE,
      height: POST_IMAGE_MAX_SIDE,
      fit: 'inside',
      withoutEnlargement: true,
    } as const;
  }
  // withoutEnlargement can't do this: with 'cover' it returns a small picture uncropped.
  const side = Math.min(AVATAR_MAX_SIDE, original.width, original.height);
  return { width: side, height: side, fit: 'cover', position: 'centre' } as const;
}
