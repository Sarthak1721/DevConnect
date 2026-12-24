import { Writable } from 'node:stream';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app';
import type * as LoggerModule from '../../src/lib/logger';
import { resetDatabase, resetRedis } from '../helpers/db';
import { accessTokenFor, createUser } from '../helpers/factories';
import { FAKE_CLOUDINARY_ERROR, FakeCloudinary } from '../helpers/fake-cloudinary';
import { expectNoForgottenImages, expireImages, pictureFile } from '../helpers/images';

/**
 * Every log line while images are uploaded, refused and deleted, at the most verbose level, with
 * the production logger's options.
 */
const lines = vi.hoisted((): string[] => []);

vi.mock('../../src/lib/logger', async (importOriginal) => {
  const actual = await importOriginal<typeof LoggerModule>();
  const destination = new Writable({
    write(chunk: Buffer, _encoding, done) {
      lines.push(chunk.toString());
      done();
    },
  });
  return { ...actual, logger: actual.createLogger({ level: 'trace', destination }) };
});

const cloudinary = new FakeCloudinary();
const app = createApp();

beforeAll(() => cloudinary.start());
afterAll(() => cloudinary.stop());
beforeEach(async () => {
  cloudinary.reset();
  await Promise.all([resetDatabase(), resetRedis()]);
  lines.length = 0;
});

const event = (name: string): Record<string, unknown> => {
  const line = lines.find((text) => text.includes(`"event":"${name}"`));
  expect(line, name).toBeDefined();
  return JSON.parse(line ?? '{}') as Record<string, unknown>;
};

describe('logs of an image', () => {
  it('hold sizes, durations, ids and reasons, but no file name, credential or foreign text', async () => {
    const user = await createUser();
    const token = `Bearer ${await accessTokenFor(user.id)}`;
    const send = (file: Buffer, type = 'image/jpeg') =>
      request(app)
        .post('/api/v1/images')
        .set('Authorization', token)
        .set('Content-Type', type)
        .set('Content-Disposition', 'attachment; filename="zebra-quartz-holiday.jpg"')
        .send(file);

    const file = await pictureFile();
    expect((await send(file)).status).toBe(201);
    expect((await send(file, 'image/gif')).status).toBe(415);
    expect((await send(Buffer.from('zebra-quartz text'))).status).toBe(400);

    cloudinary.mode = 'unauthorized';
    expect((await send(file)).status).toBe(503);
    await expireImages();
    expect((await send(file)).status).toBe(503); // starts the cleaner, which fails too
    await expectNoForgottenImages(cloudinary);
    cloudinary.mode = 'ok';
    await expireImages();
    expect((await send(file)).status).toBe(201);
    await expectNoForgottenImages(cloudinary);

    expect(event('image.uploaded')).toMatchObject({
      userId: user.id,
      kind: 'post',
      inputBytes: file.length,
      width: 64,
      height: 48,
      outputBytes: expect.any(Number) as number,
      processMs: expect.any(Number) as number,
      uploadMs: expect.any(Number) as number,
    });
    expect(event('image.refused')).toMatchObject({ userId: user.id, reason: 'type' });
    expect(event('image.upload_failed')).toMatchObject({ status: 401 });
    expect(event('image.delete_failed')).toMatchObject({
      publicId: expect.stringMatching(/^dev\/posts\//) as string,
      attempts: 1,
      status: 401,
    });
    expect(event('image.deleted')).toMatchObject({ attempts: expect.any(Number) as number });

    const log = lines.join('');
    for (const secret of [
      'zebra-quartz',
      FAKE_CLOUDINARY_ERROR,
      'integration_tests_only_not_real',
    ]) {
      expect(log).not.toContain(secret);
    }
  });
});
