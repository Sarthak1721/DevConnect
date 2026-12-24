import type { PostImage as PostImageData } from '@devconnect/shared';
import Image from 'next/image';
import { postImageLoader } from '@/lib/image-loader';

const MAX_HEIGHT_REM = 32;

/**
 * A post's image, linking to the full-size picture. With its width and height known, the browser
 * keeps the space free before it loads, so nothing jumps. It fills the column, but is never shown
 * larger than it is, nor higher than 32rem.
 *
 * `sizes` needs a plain "vw" number: without one, next/image also offers the avatar widths, and
 * those don't exist for a post's image (lib/image-loader.ts). The column is 37rem wide at most.
 */
export function PostImage({ image }: { image: PostImageData }) {
  const { url, width, height, alt } = image;
  const widthAtMaxHeight = (MAX_HEIGHT_REM * width) / height;
  return (
    <a
      href={url}
      rel="noopener noreferrer"
      className="block w-fit max-w-full rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
    >
      <Image
        loader={postImageLoader}
        src={url}
        alt={alt ?? 'Image without a description'}
        width={width}
        height={height}
        sizes="(min-width: 42rem) 37rem, 100vw"
        className="h-auto rounded-md bg-line"
        style={{ width: `min(${width}px, ${widthAtMaxHeight.toFixed(2)}rem)` }}
      />
      <span className="sr-only">Open the full-size picture</span>
    </a>
  );
}
