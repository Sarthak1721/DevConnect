import {
  IMAGE_CONTENT_TYPES,
  IMAGE_MAX_PIXELS,
  IMAGE_SIGNATURE_BYTES,
  type ImageContentType,
  imageTypeOf,
  UNUSABLE_IMAGE_MESSAGE,
  WRONG_IMAGE_TYPE_MESSAGE,
} from '@devconnect/shared';

/**
 * Makes a picture small enough to upload quickly, in the browser (docs/adr/0025). It saves time
 * and data only: the API checks and re-encodes every picture itself and trusts nothing from here.
 */

const MB = 1024 * 1024;
const MAX_SIDE = 2048;
const QUALITY = 0.92;

/** For <input type="file" accept>. */
export const IMAGE_ACCEPT = IMAGE_CONTENT_TYPES.join(',');

/** A file that can't become an upload; the message is for the person who chose it. */
export class ImageFileError extends Error {}

type Picture = { type: ImageContentType; bytes: number; width: number; height: number };

/**
 * What to do with a picture: null sends the file unchanged, else it's drawn at this size and saved
 * as this type.
 *
 * A PNG stays a PNG: it's usually a screenshot, and a browser's WebP halves the colour resolution,
 * which blurs coloured text for good. So a small PNG may also have long sides.
 */
export function shrinkPlan({ type, bytes, width, height }: Picture): {
  width: number;
  height: number;
  type: 'image/png' | 'image/webp';
} | null {
  const longest = Math.max(width, height);
  const fits = type === 'image/png' ? width * height <= IMAGE_MAX_PIXELS : longest <= MAX_SIDE;
  if (bytes <= MB && fits) return null;

  const scale = Math.min(1, MAX_SIDE / longest);
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    type: type === 'image/png' ? 'image/png' : 'image/webp',
  };
}

/** Whether a drawn PNG is still too heavy, and is saved as WebP after all. */
export const isHeavyPng = (bytes: number): boolean => bytes > 2 * MB;

/** The file to upload for a chosen file. Throws ImageFileError for one the browser can't read. */
export async function shrinkImage(file: Blob): Promise<Blob> {
  // The real type, from the first bytes: File.type is only a guess from the file's name.
  const start = new Uint8Array(await file.slice(0, IMAGE_SIGNATURE_BYTES).arrayBuffer());
  const type = imageTypeOf(start);
  if (type === null) throw new ImageFileError(WRONG_IMAGE_TYPE_MESSAGE);

  let bitmap: ImageBitmap;
  try {
    // Phones save photos sideways with a note to turn them. Applying the note is the default. Don't
    // ask for it: { imageOrientation: 'from-image' } is an error in Chrome 111 and in Safari before
    // 17.2, whatever MDN's table says (WebKit's ImageBitmapOptions.idl), and then no picture works.
    bitmap = await createImageBitmap(file);
  } catch {
    throw new ImageFileError(UNUSABLE_IMAGE_MESSAGE);
  }

  try {
    const { width, height } = bitmap;
    const plan = shrinkPlan({ type, bytes: file.size, width, height });
    if (plan === null) return file.type === type ? file : new Blob([file], { type });

    if (plan.type === 'image/png') {
      const png = await encode(draw(bitmap, plan), 'image/png');
      if (!isHeavyPng(png.size)) return png;
    }
    const webp = await encode(draw(bitmap, plan), 'image/webp');
    if (webp.type === 'image/webp') return webp;
    // Safari can't write WebP and answers with a PNG. JPEG has no transparency: put it on white.
    return await encode(draw(bitmap, plan, 'white'), 'image/jpeg');
  } finally {
    bitmap.close(); // Frees the decoded picture now: a large photo holds about 50 MB.
  }
}

function draw(
  bitmap: ImageBitmap,
  { width, height }: { width: number; height: number },
  background?: string,
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (context === null) throw new ImageFileError(UNUSABLE_IMAGE_MESSAGE);
  if (background !== undefined) {
    context.fillStyle = background;
    context.fillRect(0, 0, width, height);
  }
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, 0, 0, width, height);
  return canvas;
}

async function encode(canvas: HTMLCanvasElement, type: ImageContentType): Promise<Blob> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, QUALITY));
  if (blob === null) throw new ImageFileError(UNUSABLE_IMAGE_MESSAGE);
  return blob;
}
