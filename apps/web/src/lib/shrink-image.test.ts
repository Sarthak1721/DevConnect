import { UNUSABLE_IMAGE_MESSAGE, WRONG_IMAGE_TYPE_MESSAGE } from '@devconnect/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isHeavyPng, shrinkImage, shrinkPlan } from './shrink-image';

const MB = 1024 * 1024;

describe('shrinkPlan', () => {
  it.each(['image/jpeg', 'image/webp'] as const)('%s: small files are sent unchanged', (type) => {
    expect(shrinkPlan({ type, bytes: MB, width: 2048, height: 2048 })).toBeNull();
  });

  it.each(['image/jpeg', 'image/webp'] as const)('%s: others become a WebP', (type) => {
    // A 12-megapixel phone photo, upright.
    expect(shrinkPlan({ type, bytes: 5 * MB, width: 3024, height: 4032 })).toEqual({
      width: 1536,
      height: 2048,
      type: 'image/webp',
    });
    // Too many bytes only: the size stays.
    expect(shrinkPlan({ type, bytes: MB + 1, width: 800, height: 600 })).toEqual({
      width: 800,
      height: 600,
      type: 'image/webp',
    });
    // One side too long only.
    expect(shrinkPlan({ type, bytes: 1000, width: 2049, height: 10 })?.width).toBe(2048);
  });

  it('a small PNG is sent unchanged whatever its sides, within the pixel limit', () => {
    const type = 'image/png';
    expect(shrinkPlan({ type, bytes: MB, width: 2560, height: 1440 })).toBeNull();
    expect(shrinkPlan({ type, bytes: MB, width: 4096, height: 3072 })).toBeNull();
    expect(shrinkPlan({ type, bytes: MB, width: 4097, height: 3072 })).toMatchObject({ type });
  });

  it('a large PNG stays a PNG', () => {
    expect(shrinkPlan({ type: 'image/png', bytes: 3 * MB, width: 2560, height: 1440 })).toEqual({
      width: 2048,
      height: 1152,
      type: 'image/png',
    });
    expect(isHeavyPng(2 * MB)).toBe(false);
    expect(isHeavyPng(2 * MB + 1)).toBe(true);
  });

  it('never makes a side disappear', () => {
    expect(shrinkPlan({ type: 'image/jpeg', bytes: 1000, width: 10_000, height: 1 })).toMatchObject(
      { width: 2048, height: 1 },
    );
  });
});

describe('shrinkImage', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('says that a damaged picture is damaged, not that it has the wrong type', async () => {
    const decode = vi.fn().mockRejectedValue(new Error('The source image could not be decoded.'));
    vi.stubGlobal('createImageBitmap', decode);
    const halfJpeg = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16])]);
    await expect(shrinkImage(halfJpeg)).rejects.toThrow(UNUSABLE_IMAGE_MESSAGE);
    // Without options: older browsers refuse 'from-image' (see shrinkImage).
    expect(decode.mock.calls).toEqual([[halfJpeg]]);
  });

  it('refuses a file that is not a picture, whatever its type says', async () => {
    const file = new Blob(['GIF89a, or anything else'], { type: 'image/png' });
    await expect(shrinkImage(file)).rejects.toThrow(WRONG_IMAGE_TYPE_MESSAGE);
  });
});
