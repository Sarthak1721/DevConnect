import { once } from 'node:events';
import { type ClientRequest, createServer, request as httpRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Writable } from 'node:stream';
import { IMAGE_MAX_BYTES } from '@devconnect/shared';
import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app';
import type * as LoggerModule from '../../src/lib/logger';
import { authenticate } from '../../src/middleware/authenticate';
import { errorHandler } from '../../src/middleware/error-handler';
import { httpLogger } from '../../src/middleware/http-logger';
import { receiveImage } from '../../src/middleware/receive-image';
import { UploadPlaces } from '../../src/modules/images/image-queue';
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

describe('a refused upload writes one line, with its reason', () => {
  const places = new UploadPlaces(1);
  const smallApp = express();
  smallApp.use(httpLogger);
  smallApp.post(
    '/images',
    authenticate,
    receiveImage(() => Promise.resolve(), { places, bodyTimeoutMs: 200 }),
  );
  smallApp.use(errorHandler);
  let server: Server;

  beforeAll(async () => {
    server = createServer(smallApp).listen(0, '127.0.0.1');
    await once(server, 'listening');
  });
  afterAll(() => {
    server.closeAllConnections();
    server.close();
  });

  /** Sends the headers and the beginning of a body that never ends. */
  async function begin(headers: Record<string, string> = {}): Promise<ClientRequest> {
    const user = await createUser();
    const req = httpRequest({
      port: (server.address() as AddressInfo).port,
      host: '127.0.0.1',
      method: 'POST',
      path: '/images',
      headers: {
        Authorization: `Bearer ${await accessTokenFor(user.id)}`,
        'Content-Type': 'image/jpeg',
        'Content-Length': '1000',
        ...headers,
      },
    });
    req.on('error', () => undefined); // the server or the test ends the connection
    req.write('begin');
    return req;
  }

  async function expectOneRefusal(reason: string): Promise<void> {
    // Over when the request has its own line and its place is free: then nothing more is written.
    await vi.waitFor(() => {
      expect(lines.some((line) => line.includes('"responseTime"'))).toBe(true);
      expect(event('image.refused')).toMatchObject({ reason });
      expect(places.taken).toBe(0);
    });
    expect(lines.filter((line) => line.includes('"event":"image.refused"'))).toHaveLength(1);
  }

  it('type', async () => {
    const req = await begin({ 'Content-Type': 'image/gif' });
    await expectOneRefusal('type');
    req.destroy();
  });

  it('too_large, from the header', async () => {
    const req = await begin({ 'Content-Length': String(IMAGE_MAX_BYTES + 1) });
    await expectOneRefusal('too_large');
    req.destroy();
  });

  it('busy', async () => {
    const place = places.take();
    const req = await begin();
    await vi.waitFor(() => expect(event('image.refused')).toBeDefined());
    place?.connectionClosed();
    place?.workEnded();
    await expectOneRefusal('busy');
    req.destroy();
  });

  it('body_timeout', async () => {
    await begin();
    await expectOneRefusal('body_timeout');
  });

  it('client_gone', async () => {
    const req = await begin();
    await vi.waitFor(() => expect(places.taken).toBe(1));
    req.destroy();
    await expectOneRefusal('client_gone');
  });
});
