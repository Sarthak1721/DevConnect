import { DELIVERED_WIDTHS, deliveredImageUrl } from '@devconnect/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import nextConfig from '../../next.config';
import { avatarLoader, postImageLoader } from './image-loader';

const POST = 'https://res.cloudinary.com/demo/image/upload/v1/dev/posts/a.jpg';
const AVATAR = 'https://res.cloudinary.com/demo/image/upload/v1/dev/avatars/a.jpg';
const GITHUB = 'https://avatars.githubusercontent.com/u/583231?v=4';

const configured = [
  ...(nextConfig.images?.imageSizes ?? []),
  ...(nextConfig.images?.deviceSizes ?? []),
];

describe('the image loaders', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('knows exactly the sizes that are made', () => {
    expect(configured).toEqual([...DELIVERED_WIDTHS.avatar, ...DELIVERED_WIDTHS.post]);
  });

  // A size that wasn't made is a broken picture, so every width Next can ask for is checked.
  it.each([
    [96, 640, 96],
    [192, 640, 192],
    [640, 640, 192],
    [1280, 1280, 192],
  ])('width %i → %i for a post, %i for an avatar', (width, post, avatar) => {
    expect(postImageLoader({ src: POST, width })).toBe(deliveredImageUrl(POST, post));
    expect(avatarLoader({ src: AVATAR, width })).toBe(deliveredImageUrl(AVATAR, avatar));
    expect(avatarLoader({ src: GITHUB, width })).toBe(`${GITHUB}&s=${avatar}`);
  });

  it('works in a browser without URL.parse (Safari 17, Chrome 125)', () => {
    class OlderUrl extends URL {}
    Object.defineProperty(OlderUrl, 'parse', { value: undefined });
    vi.stubGlobal('URL', OlderUrl);
    expect(URL.parse).toBeUndefined();

    expect(avatarLoader({ src: AVATAR, width: 96 })).toBe(deliveredImageUrl(AVATAR, 96));
    expect(avatarLoader({ src: GITHUB, width: 96 })).toBe(`${GITHUB}&s=96`);
  });

  it('leaves an address it does not know alone', () => {
    expect(avatarLoader({ src: 'https://example.com/a.jpg', width: 96 })).toBe(
      'https://example.com/a.jpg',
    );
    expect(avatarLoader({ src: '/a.jpg', width: 96 })).toBe('/a.jpg');
  });
});
