import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  type CloudinaryClient,
  cloudinaryClientFromEnv,
  CloudinaryError,
} from '../../src/modules/images/cloudinary.client';
import { serializeError } from '../../src/lib/logger';
import { FAKE_CLOUDINARY_ERROR, FakeCloudinary } from '../helpers/fake-cloudinary';

// The Cloudinary client against the fake server: what it sends, and which answers it accepts.
const cloudinary = new FakeCloudinary();
let client: CloudinaryClient;

beforeAll(async () => {
  await cloudinary.start();
  const configured = cloudinaryClientFromEnv();
  if (!configured) throw new Error('vitest.integration.config.ts sets the credentials');
  client = configured;
});
afterAll(() => cloudinary.stop());
beforeEach(() => cloudinary.reset());

const file = Buffer.from('a picture');
const upload = () => client.upload(file, 'dev/posts/a', 'post');

async function failure(work: Promise<unknown>): Promise<CloudinaryError> {
  const error: unknown = await work.then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  if (!(error instanceof CloudinaryError)) throw new Error('expected a failure', { cause: error });
  return error;
}

describe('upload', () => {
  it('stores the bytes under our id, never over another image, with both sizes', async () => {
    const url = await upload();
    expect(url).toMatch(/^https:\/\/res\.cloudinary\.com\/.*\/dev\/posts\/a\.jpg$/);
    expect(cloudinary.images.get('dev/posts/a')?.equals(file)).toBe(true);
    expect(cloudinary.uploads).toEqual([
      {
        publicId: 'dev/posts/a',
        eager: 'c_limit,f_webp,q_80,w_640|c_limit,f_webp,q_80,w_1280',
        overwrite: 'false',
      },
    ]);
  });

  it.each([
    ['server_error', 500],
    ['unauthorized', 401],
    ['stores_then_breaks', null],
    ['foreign_address', 200],
    ['wrong_sizes', 200],
  ] as const)('fails when Cloudinary answers with %s', async (mode, status) => {
    cloudinary.mode = mode;
    const error = await failure(upload());
    expect(error.status).toBe(status);
    // Neither Cloudinary's words nor our credentials can reach a log line.
    const logged = JSON.stringify(serializeError(error));
    expect(logged).not.toContain(FAKE_CLOUDINARY_ERROR);
    expect(logged).not.toContain('integration_tests_only_not_real');
  });
});

describe('delete', () => {
  it('also clears the CDN, and accepts an image that is already gone', async () => {
    await upload();
    await client.destroy('dev/posts/a');
    await client.destroy('dev/posts/a');
    expect(cloudinary.images.size).toBe(0);
    expect(cloudinary.destroys).toEqual([
      { publicId: 'dev/posts/a', invalidate: 'true' },
      { publicId: 'dev/posts/a', invalidate: 'true' },
    ]);
  });

  it('fails when Cloudinary does', async () => {
    cloudinary.mode = 'server_error';
    expect((await failure(client.destroy('dev/posts/a'))).status).toBe(500);
  });
});
