import { crc32 } from 'node:zlib';
import { type ImageKind, imageTypeOf } from '@devconnect/shared';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { isAnimatedPng } from './image-type';
import {
  ImageRefusedError,
  processImage,
  type RefusalReason,
  refusalReasonOf,
} from './process-image';

/** A picture whose left half is red and right half is blue. */
function halves(width: number, height: number): Buffer {
  const raw = Buffer.alloc(width * height * 3);
  for (let i = 0; i < width * height; i += 1) raw[i * 3 + (i % width < width / 2 ? 0 : 2)] = 255;
  return raw;
}

const picture = (width: number, height: number) =>
  sharp(halves(width, height), { raw: { width, height, channels: 3 } });

async function pixel(file: Buffer, x: number, y: number): Promise<number[]> {
  const { data, info } = await sharp(file).raw().toBuffer({ resolveWithObject: true });
  const start = (y * info.width + x) * info.channels;
  return [...data.subarray(start, start + 3)];
}

const isRed = ([r = 0, , b = 0]: number[]) => r > 200 && b < 60;
const isBlue = ([r = 0, , b = 0]: number[]) => b > 200 && r < 60;

async function refusal(file: Buffer, kind: ImageKind = 'post'): Promise<RefusalReason> {
  const error: unknown = await processImage(file, kind).then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  if (!(error instanceof ImageRefusedError))
    throw new Error('expected a refusal', { cause: error });
  return error.reason;
}

/** Turns a PNG into an animated one, by adding an acTL chunk after its header. */
function animate(png: Buffer): Buffer {
  const chunk = Buffer.alloc(20);
  chunk.writeUInt32BE(8, 0);
  chunk.write('acTL', 4, 'latin1');
  chunk.writeUInt32BE(2, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, 16)), 16);
  return Buffer.concat([png.subarray(0, 33), chunk, png.subarray(33)]);
}

describe('the first-bytes check', () => {
  it('knows JPEG, PNG and WebP by their first bytes', async () => {
    const image = picture(8, 8);
    expect(imageTypeOf(await image.clone().jpeg().toBuffer())).toBe('image/jpeg');
    expect(imageTypeOf(await image.clone().png().toBuffer())).toBe('image/png');
    expect(imageTypeOf(await image.clone().webp().toBuffer())).toBe('image/webp');
  });

  it.each(['', 'GIF89a', '<svg xmlns="http://www.w3.org/2000/svg"/>', 'RIFF1234WAVE', '%PDF-1.7'])(
    'refuses %j',
    async (start) => {
      expect(imageTypeOf(Buffer.from(start))).toBeNull();
      expect(await refusal(Buffer.from(start))).toBe('type');
    },
  );
});

describe('processImage', () => {
  it('removes the GPS position and every other piece of metadata', async () => {
    const image = picture(80, 60);
    const photo = await image
      .withExif({
        IFD0: { Make: 'PhoneMaker' },
        IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '18/1 31/1 0/1' },
      })
      .jpeg()
      .toBuffer();
    // The proof needs a photo that really has them.
    expect((await sharp(photo).metadata()).exif).toBeDefined();
    expect(photo.includes('PhoneMaker')).toBe(true);

    const { data } = await processImage(photo, 'post');
    const metadata = await sharp(data).metadata();
    expect(metadata).toMatchObject({ format: 'jpeg' });
    for (const key of ['exif', 'icc', 'iptc', 'xmp', 'orientation'] as const) {
      expect(metadata[key], key).toBeUndefined();
    }
    expect(data.includes('PhoneMaker')).toBe(false);
    expect(data.includes('Exif')).toBe(false);
  });

  it('turns a photo stored sideways (orientation 6) upright', async () => {
    const image = picture(80, 60);
    const photo = await image.withMetadata({ orientation: 6 }).jpeg().toBuffer();

    const result = await processImage(photo, 'post');
    // Orientation 6 = "turn 90° clockwise": the left (red) half becomes the top.
    expect(result).toMatchObject({ width: 60, height: 80 });
    expect(isRed(await pixel(result.data, 30, 10))).toBe(true);
    expect(isBlue(await pixel(result.data, 30, 70))).toBe(true);
  });

  it.each([
    ['post', 3200, 1000, 1600, 500],
    ['post', 1000, 3200, 500, 1600],
    ['post', 300, 200, 300, 200], // never enlarged
    ['avatar', 1200, 800, 512, 512],
    ['avatar', 300, 200, 200, 200], // a smaller square, not enlarged
  ] as const)('%s of %i × %i becomes %i × %i', async (kind, w, h, width, height) => {
    const file = await picture(w, h).png().toBuffer();
    const result = await processImage(file, kind);
    expect(result).toMatchObject({ width, height });
    expect(await sharp(result.data).metadata()).toMatchObject({ width, height, format: 'jpeg' });
  });

  it('cuts an avatar from the centre', async () => {
    const { data } = await processImage(await picture(900, 300).png().toBuffer(), 'avatar');
    expect(isRed(await pixel(data, 20, 150))).toBe(true);
    expect(isBlue(await pixel(data, 280, 150))).toBe(true);
  });

  it('makes transparent parts white', async () => {
    const file = await sharp({
      create: { width: 20, height: 20, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
    })
      .png()
      .toBuffer();
    const { data } = await processImage(file, 'post');
    expect(await pixel(data, 10, 10)).toEqual([255, 255, 255]);
  });

  it('accepts exactly 4096 × 3072 pixels and refuses one row more', async () => {
    const solid = (height: number) =>
      sharp({ create: { width: 4096, height, channels: 3, background: '#336699' } })
        .png()
        .toBuffer();
    expect(await processImage(await solid(3072), 'post')).toMatchObject({ width: 1600 });
    expect(await refusal(await solid(3073))).toBe('too_many_pixels');
  });

  it('refuses animated WebP and PNG', async () => {
    // Two different frames: identical ones would be merged into a still picture.
    const still = halves(10, 10);
    const webp = await sharp(Buffer.concat([still, still.map((value) => 255 - value)]), {
      raw: { width: 10, height: 20, channels: 3, pageHeight: 10 },
    })
      .webp({ loop: 0, lossless: true })
      .toBuffer();
    const png = await picture(10, 10).png().toBuffer();
    expect(isAnimatedPng(png)).toBe(false);
    expect(isAnimatedPng(animate(png))).toBe(true);
    expect(await refusal(animate(png))).toBe('animated');
    expect((await sharp(webp).metadata()).pages).toBe(2);
    expect(await refusal(webp)).toBe('animated');
  });

  it('refuses damaged files', async () => {
    const jpeg = await picture(400, 300).jpeg().toBuffer();
    expect(await refusal(jpeg.subarray(0, jpeg.length / 2))).toBe('damaged');
    expect(await refusal(Buffer.concat([jpeg.subarray(0, 20), Buffer.alloc(500)]))).toBe('damaged');
    const png = await picture(400, 300).png().toBuffer();
    expect(await refusal(png.subarray(0, 60))).toBe('damaged');
  });

  it('keeps the coloured text of a code screenshot readable', async () => {
    // Letters are thin strokes: here 2-pixel lines in an editor's colours on its dark background.
    const [width, height] = [600, 300];
    const colours = [
      [198, 120, 221],
      [224, 108, 117],
      [97, 175, 239],
      [152, 195, 121],
    ];
    const raw = Buffer.alloc(width * height * 3);
    const text: number[] = [];
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const stroke = x % 7 < 2 && y % 20 < 12;
        const colour = stroke ? colours[Math.floor(x / 70 + y / 20) % 4] : [40, 44, 52];
        raw.set(colour ?? [], (y * width + x) * 3);
        if (stroke) text.push((y * width + x) * 3);
      }
    }
    const file = await sharp(raw, { raw: { width, height, channels: 3 } })
      .png()
      .toBuffer();

    const colourError = async (jpeg: Buffer) => {
      const decoded = await sharp(jpeg).raw().toBuffer();
      let sum = 0;
      for (const i of text) {
        const [r = 0, g = 0, b = 0] = [0, 1, 2].map(
          (c) => (decoded[i + c] ?? 0) - (raw[i + c] ?? 0),
        );
        sum += (-0.169 * r - 0.331 * g + 0.5 * b) ** 2 + (0.5 * r - 0.419 * g - 0.081 * b) ** 2;
      }
      return Math.sqrt(sum / text.length / 2);
    };

    const ours = await colourError((await processImage(file, 'post')).data);
    const usual = await colourError(await sharp(file).jpeg({ quality: 88 }).toBuffer());
    expect(ours).toBeLessThan(8);
    expect(ours).toBeLessThan(usual / 2);
  });
});

describe('refusalReasonOf', () => {
  it.each([
    ['Input image exceeds pixel limit', 'too_many_pixels'],
    ['timeout: 41% complete', 'timeout'],
    ['VipsJpeg: premature end of JPEG image', 'damaged'],
  ])('%s → %s', (message, reason) => {
    expect(refusalReasonOf(new Error(message))).toBe(reason);
  });
});
