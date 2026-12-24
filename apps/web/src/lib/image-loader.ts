import { DELIVERED_WIDTHS, deliveredImageUrl, type ImageKind } from '@devconnect/shared';

/**
 * The addresses next/image puts in a picture's srcset. Passing a loader means Next never uses
 * Vercel's image optimizer: Cloudinary has made the sizes already (docs/adr/0025).
 *
 * Next may ask for any width in next.config.ts, whichever kind of picture it's for. Only the sizes
 * made for this kind exist (Cloudinary refuses all others), so the answer is always one of them:
 * the smallest that is large enough, else the largest.
 */
function madeWidth(kind: ImageKind, width: number): number {
  const widths: readonly number[] = DELIVERED_WIDTHS[kind];
  return widths.find((made) => made >= width) ?? Math.max(...widths);
}

const GITHUB_PHOTOS = 'https://avatars.githubusercontent.com/';

type LoaderInput = { src: string; width: number };

export function postImageLoader({ src, width }: LoaderInput): string {
  return deliveredImageUrl(src, madeWidth('post', width));
}

/** An avatar is an uploaded photo or a GitHub one, which GitHub resizes through `s`. */
export function avatarLoader({ src, width }: LoaderInput): string {
  const size = madeWidth('avatar', width);
  // Not URL.parse(): Safari 17 and Chrome 125 don't have it, and an error here takes the whole page
  // down.
  if (!src.startsWith(GITHUB_PHOTOS)) return deliveredImageUrl(src, size);
  const url = new URL(src);
  url.searchParams.set('s', String(size));
  return url.toString();
}
