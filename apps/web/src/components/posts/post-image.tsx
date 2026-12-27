import type { PostImage as PostImageData } from '@devconnect/shared';
import Image from 'next/image';
import { postImageLoader } from '@/lib/image-loader';

const MAX_HEIGHT_REM = 32;
/** The widest column a post has: 820 px less the 80 px of its line. */
const COLUMN_REM = 46.25;

/**
 * A post's image, linking to the full-size picture. With its width and height known, the browser
 * keeps the space free before it loads, so nothing jumps. It fills the column, but is never shown
 * larger than it is, nor higher than 32rem.
 *
 * `sizes` tells the browser how wide it will be, so that a tall picture isn't loaded in the size of a wide
 * one. It needs a plain "vw" number: without one, next/image also offers the avatar widths, and those don't
 * exist for a post's image (lib/image-loader.ts).
 */
export function PostImage({ image }: { image: PostImageData }) {
  const { url, width, height, alt } = image;
  const widthAtMaxHeight = (MAX_HEIGHT_REM * width) / height;
  const shown = Math.min(COLUMN_REM, widthAtMaxHeight);
  return (
    <a href={url} rel="noopener noreferrer" className="block w-fit max-w-full rounded-2xl">
      <Image
        loader={postImageLoader}
        src={url}
        alt={alt ?? 'Image without a description'}
        width={width}
        height={height}
        sizes={`(min-width: ${(shown + 4).toFixed(2)}rem) ${shown.toFixed(2)}rem, 100vw`}
        className="h-auto rounded-2xl bg-surface"
        style={{ width: `min(${width}px, ${widthAtMaxHeight.toFixed(2)}rem)` }}
      />
      <span className="sr-only">Open the full-size picture</span>
    </a>
  );
}
