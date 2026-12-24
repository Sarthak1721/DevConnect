import { describe, expect, it } from 'vitest';
import { deliveredImageUrl, imageTransformation } from './images';

describe('deliveredImageUrl', () => {
  const stored = 'https://res.cloudinary.com/demo/image/upload/v1/dev/posts/a.jpg';

  it('puts the transformation where Cloudinary expects it', () => {
    expect(deliveredImageUrl(stored, 640)).toBe(
      'https://res.cloudinary.com/demo/image/upload/c_limit,f_webp,q_80,w_640/v1/dev/posts/a.webp',
    );
  });

  it('contains exactly the text the API asks Cloudinary to make', () => {
    expect(deliveredImageUrl(stored, 96)).toContain(`/${imageTransformation(96)}/`);
  });

  it('leaves an address that is not a Cloudinary upload alone', () => {
    const github = 'https://avatars.githubusercontent.com/u/1?v=4';
    expect(deliveredImageUrl(github, 96)).toBe(github);
  });
});
