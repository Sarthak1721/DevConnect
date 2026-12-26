import { once } from 'node:events';
import {
  createServer,
  type IncomingHttpHeaders,
  request as httpRequest,
  type Server,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { json } from 'node:stream/consumers';
import {
  apiErrorSchema,
  apiSuccessSchema,
  avatarResultSchema,
  IMAGE_MAX_BYTES,
  uploadedImageSchema,
} from '@devconnect/shared';
import { eq } from 'drizzle-orm';
import express from 'express';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app';
import { db } from '../../src/db/client';
import { users } from '../../src/db/schema';
import { RATE_LIMITS } from '../../src/lib/rate-limit';
import { redis } from '../../src/lib/redis';
import { authenticate } from '../../src/middleware/authenticate';
import { httpLogger } from '../../src/middleware/http-logger';
import { receiveImage } from '../../src/middleware/receive-image';
import { processing, UploadPlaces, uploadPlaces } from '../../src/modules/images/image-queue';
import { resetDatabase, resetRedis } from '../helpers/db';
import { accessTokenFor, createUser } from '../helpers/factories';
import { FAKE_CLOUDINARY_ERROR, FakeCloudinary } from '../helpers/fake-cloudinary';
import { expectNoForgottenImages, listedImages, pictureFile } from '../helpers/images';

// POST /images and PUT/DELETE /users/me/avatar against a fake Cloudinary (docs/adr/0025).
const cloudinary = new FakeCloudinary();
const app = createApp();
let server: Server;

beforeAll(async () => {
  await cloudinary.start();
  // Some tests need a real connection: half a body, or hanging up.
  server = createServer(app).listen(0, '127.0.0.1');
  await once(server, 'listening');
});
afterAll(async () => {
  server.closeAllConnections();
  server.close();
  await cloudinary.stop();
});
beforeEach(async () => {
  cloudinary.reset();
  await Promise.all([resetDatabase(), resetRedis()]);
});
afterEach(() => expectNoForgottenImages(cloudinary));

const signIn = async (userId: string) => `Bearer ${await accessTokenFor(userId)}`;

async function person() {
  const user = await createUser();
  return { user, token: await signIn(user.id) };
}

const upload = (token: string, file: Buffer, type = 'image/jpeg') =>
  request(app)
    .post('/api/v1/images')
    .set('Authorization', token)
    .set('Content-Type', type)
    .send(file);

const putAvatar = (token: string, file: Buffer) =>
  request(app)
    .put('/api/v1/users/me/avatar')
    .set('Authorization', token)
    .set('Content-Type', 'image/jpeg')
    .send(file);

const errorOf = (body: unknown) => apiErrorSchema.parse(body);

/** Where the limiter keeps this user's bucket of uploads, and how long one upload takes to come back. */
function uploadBucket(userId: string) {
  const { name, limit, windowSeconds } = RATE_LIMITS.imageUploadPerUser;
  return { key: `rl:${name}:user:${userId}`, limit, intervalMs: (windowSeconds * 1000) / limit };
}

/** How many uploads the rate limiter has counted for this user just now. */
async function attempts(userId: string): Promise<number> {
  const { key, intervalMs } = uploadBucket(userId);
  const untilFull = Number((await redis.get(key)) ?? 0) - Date.now();
  return untilFull <= 0 ? 0 : Math.round(untilFull / intervalMs);
}

async function useUpAttempts(userId: string): Promise<void> {
  const { key, limit, intervalMs } = uploadBucket(userId);
  await redis.set(key, String(Date.now() + limit * intervalMs));
}

/** Opens a request on a real connection, and sends only what the test writes. */
function open(token: string, headers: Record<string, string>, target = server) {
  const { port } = target.address() as AddressInfo;
  const req = httpRequest({
    port,
    host: '127.0.0.1',
    method: 'POST',
    path: '/api/v1/images',
    headers: { Authorization: token, 'Content-Type': 'image/jpeg', ...headers },
  });
  const answer = new Promise<{ status?: number; headers: IncomingHttpHeaders; body: unknown }>(
    (resolve, reject) => {
      req.on('error', reject);
      req.on('response', (res) => {
        json(res).then(
          (body) => resolve({ status: res.statusCode, headers: res.headers, body }),
          reject,
        );
      });
    },
  );
  answer.catch(() => undefined); // a test that hangs up on purpose doesn't wait for the answer
  req.flushHeaders();
  return { req, answer };
}

const placesTaken = (count: number) =>
  vi.waitFor(() => expect(uploadPlaces.taken).toBe(count), { timeout: 5_000 });

describe('POST /images', () => {
  it('stores a clean JPEG and answers 201 with an image that waits for its post', async () => {
    const { user, token } = await person();
    const response = await upload(
      token,
      await pictureFile({ width: 2000, height: 1000, format: 'png' }),
      'image/png',
    );

    expect(response.status).toBe(201);
    const { data } = apiSuccessSchema(uploadedImageSchema).parse(response.body);
    expect(data).toMatchObject({ width: 1600, height: 800 });

    const [row] = await listedImages();
    expect(row).toMatchObject({ id: data.id, ownerId: user.id, url: data.url, attempts: 0 });
    expect(row?.publicId).toMatch(/^dev\/posts\/[0-9a-f-]{36}$/);
    const hours = (Date.parse(data.expiresAt) - Date.now()) / 3_600_000;
    expect(hours).toBeGreaterThan(23.9);
    expect(hours).toBeLessThanOrEqual(24.01);

    const stored = cloudinary.images.get(row?.publicId ?? '');
    expect(await sharp(stored).metadata()).toMatchObject({ format: 'jpeg', width: 1600 });
  });

  it('believes the first bytes, not the header: a JPEG labelled as PNG is fine', async () => {
    const { token } = await person();
    expect((await upload(token, await pictureFile(), 'image/png')).status).toBe(201);
  });

  it.each([
    ['text', Buffer.from('not a picture'), 'Choose a JPEG, PNG or WebP image.'],
    ['nothing', Buffer.alloc(0), 'Choose a JPEG, PNG or WebP image.'],
    ['a damaged JPEG', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]), "This image can't be used."],
  ])('refuses %s with 400', async (_name, file, message) => {
    const { token } = await person();
    const response = await upload(token, file);
    expect(response.status).toBe(400);
    expect(errorOf(response.body)).toMatchObject({ error: { code: 'VALIDATION_ERROR' } });
    expect(errorOf(response.body).message).toContain(message);
    expect(await listedImages()).toEqual([]);
  });

  it('refuses a picture with too many pixels', async () => {
    const { token } = await person();
    const file = await pictureFile({ width: 4096, height: 3073, format: 'png' });
    expect((await upload(token, file, 'image/png')).status).toBe(400);
  });

  it('needs a signed-in user', async () => {
    const response = await request(app).post('/api/v1/images').set('Content-Type', 'image/jpeg');
    expect(response.status).toBe(401);
  });

  it('refuses another Content-Type and a compressed body with 415', async () => {
    const { token } = await person();
    expect((await upload(token, await pictureFile(), 'image/gif')).status).toBe(415);
    const compressed = await upload(token, await pictureFile()).set('Content-Encoding', 'gzip');
    expect(compressed.status).toBe(415);
  });

  it.each([
    'server_error',
    'unauthorized',
    'stores_then_breaks',
    'foreign_address',
    'wrong_sizes',
  ] as const)(
    'answers 503 when Cloudinary fails (%s), and keeps the row for 24 hours',
    async (mode) => {
      const { token } = await person();
      cloudinary.mode = mode;
      const response = await upload(token, await pictureFile());

      expect(response.status).toBe(503);
      expect(errorOf(response.body).message).toBe(
        "Images can't be saved right now. Please try again in a moment.",
      );
      expect(JSON.stringify(response.body)).not.toContain(FAKE_CLOUDINARY_ERROR);
      // Not stored as far as we know, so nobody can attach it, but it's not forgotten either.
      const rows = await listedImages();
      expect(rows).toHaveLength(1);
      expect(rows[0]?.storedAt).toBeNull();
      expect(rows[0]?.deleteAfter.getTime()).toBeGreaterThan(Date.now() + 23 * 3_600_000);
    },
  );
});

describe('before the body is read', () => {
  // Every request here announces a body and never sends it, so an answer proves it wasn't awaited.
  it('answers 415 and 413 from the headers, without counting an attempt', async () => {
    const { user, token } = await person();
    const wrongType = open(token, { 'Content-Type': 'application/pdf', 'Content-Length': '1000' });
    expect((await wrongType.answer).status).toBe(415);
    const tooLarge = open(token, { 'Content-Length': String(IMAGE_MAX_BYTES + 1) });
    const answer = await tooLarge.answer;
    expect(answer.status).toBe(413);
    expect(errorOf(answer.body).message).toBe('Choose an image of at most 4 MB.');
    expect(await attempts(user.id)).toBe(0);
    wrongType.req.destroy();
    tooLarge.req.destroy();
  });

  it('answers 429 once 20 uploads are used up', async () => {
    const { user, token } = await person();
    await useUpAttempts(user.id);
    const { req, answer } = open(token, { 'Content-Length': '1000' });
    const { status, headers } = await answer;
    expect(status).toBe(429);
    expect(Number(headers['retry-after'])).toBeGreaterThan(0);
    req.destroy();
  });

  it('counts photos and post images together', async () => {
    const { user, token } = await person();
    await upload(token, await pictureFile());
    await putAvatar(token, await pictureFile());
    expect(await attempts(user.id)).toBe(2);
  });

  it('refuses the sixth upload in progress with 503, at no cost', async () => {
    const [slow, sixth] = [await person(), await person()];
    const waiting = Array.from({ length: 5 }, () => open(slow.token, { 'Content-Length': '1000' }));
    await placesTaken(5);

    const { req, answer } = open(sixth.token, { 'Content-Length': '1000' });
    const { status, headers } = await answer;
    expect(status).toBe(503);
    expect(headers['retry-after']).toBe('5');
    expect(await attempts(sixth.user.id)).toBe(0);
    req.destroy();

    for (const { req: other } of waiting) other.destroy();
    await placesTaken(0);
    expect((await upload(sixth.token, await pictureFile())).status).toBe(201);
  });
});

describe('the body', () => {
  it('is cut off after 4 MB when no Content-Length announced it', async () => {
    const { token } = await person();
    const { req, answer } = open(token, { 'Transfer-Encoding': 'chunked' });
    req.end(Buffer.alloc(IMAGE_MAX_BYTES + 1, 0xff));
    expect((await answer).status).toBe(413);
  });

  it('is cut off when it takes too long, and its place is free again', async () => {
    const places = new UploadPlaces(1);
    const handler = vi.fn(() => Promise.resolve());
    const slowApp = express();
    slowApp.use(httpLogger);
    slowApp.post(
      '/api/v1/images',
      authenticate,
      receiveImage(handler, { places, bodyTimeoutMs: 100 }),
    );
    const slowServer = createServer(slowApp).listen(0, '127.0.0.1');
    await once(slowServer, 'listening');
    try {
      const { token } = await person();
      const { req, answer } = open(token, { 'Content-Length': '1000' }, slowServer);
      req.write('only a part');
      await expect(answer).rejects.toThrow();
      await vi.waitFor(() => expect(places.taken).toBe(0));
      expect(handler).not.toHaveBeenCalled();
    } finally {
      slowServer.close();
    }
  });
});

describe('a client that hangs up', () => {
  it('keeps its place until the work on its picture has ended', async () => {
    const { token } = await person();
    cloudinary.delayMs = 400;
    const file = await pictureFile();
    const { req } = open(token, { 'Content-Length': String(file.length) });
    req.end(file);
    // The row is written just before the upload to Cloudinary starts.
    await vi.waitFor(async () => expect(await listedImages()).toHaveLength(1));

    req.destroy();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(uploadPlaces.taken).toBe(1);

    await placesTaken(0);
    expect(cloudinary.images.size).toBe(1); // stored, and on the list (checked after each test)
  });

  it("doesn't keep its place if it left while it was still being authenticated", async () => {
    const places = new UploadPlaces(1);
    const take = vi.spyOn(places, 'take');
    let authenticated = (): void => undefined;
    const reached = new Promise<void>((resolve) => (authenticated = resolve));
    const slowApp = express();
    slowApp.use(httpLogger);
    slowApp.post(
      '/api/v1/images',
      authenticate,
      async (_req, res, next) => {
        const gone = once(res, 'close');
        authenticated();
        await gone;
        next();
      },
      receiveImage(() => Promise.resolve(), { places }),
    );
    const slowServer = createServer(slowApp).listen(0, '127.0.0.1');
    await once(slowServer, 'listening');
    try {
      const { token } = await person();
      const { req } = open(token, { 'Content-Length': '1000' }, slowServer);
      await reached;
      req.destroy();
      await vi.waitFor(() => expect(take).toHaveBeenCalled());
      await vi.waitFor(() => expect(places.taken).toBe(0));
    } finally {
      slowServer.close();
    }
  });

  it('is skipped if it left before its turn', async () => {
    const { token } = await person();
    let finishFirst = (): void => undefined;
    const first = processing.run(() => new Promise<void>((resolve) => (finishFirst = resolve)));

    const file = await pictureFile();
    const { req } = open(token, { 'Content-Length': String(file.length) });
    await new Promise<void>((resolve) => req.end(file, resolve));
    await placesTaken(1);
    await new Promise((resolve) => setTimeout(resolve, 100)); // the body has arrived and waits
    req.destroy();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(uploadPlaces.taken).toBe(1);

    finishFirst();
    await first;
    await placesTaken(0);
    expect(cloudinary.uploads).toEqual([]);
    expect(await listedImages()).toEqual([]);
  });
});

describe('PUT and DELETE /users/me/avatar', () => {
  const avatarOf = (body: unknown) =>
    apiSuccessSchema(avatarResultSchema).parse(body).data.avatarUrl;
  const stored = async (userId: string) =>
    (await db.select().from(users).where(eq(users.id, userId)))[0];

  it('sets a square photo, replaces it and removes it, and the old ones are deleted', async () => {
    const { user, token } = await person();

    const first = await putAvatar(token, await pictureFile({ width: 900, height: 600 }));
    expect(first.status).toBe(200);
    const firstId = (await stored(user.id))?.avatarPublicId ?? '';
    expect(firstId).toMatch(/^dev\/avatars\//);
    expect(avatarOf(first.body)).toBe((await stored(user.id))?.avatarUrl);
    expect(await sharp(cloudinary.images.get(firstId)).metadata()).toMatchObject({
      width: 512,
      height: 512,
    });
    expect(await listedImages()).toEqual([]);

    await putAvatar(token, await pictureFile());
    await expectNoForgottenImages(cloudinary);
    expect(cloudinary.destroys.map((call) => call.publicId)).toEqual([firstId]);
    expect(cloudinary.images.size).toBe(1);

    const remove = () => request(app).delete('/api/v1/users/me/avatar').set('Authorization', token);
    expect(avatarOf((await remove()).body)).toBeNull();
    expect((await remove()).status).toBe(200); // nothing left to remove
    await expectNoForgottenImages(cloudinary);
    expect(cloudinary.images.size).toBe(0);
    expect(await listedImages()).toEqual([]);
  });

  it('answers 401 for a deleted account, and keeps the uploaded image on the list', async () => {
    const { user, token } = await person();
    await db.delete(users).where(eq(users.id, user.id));
    expect((await putAvatar(token, await pictureFile())).status).toBe(401);
    expect(await listedImages()).toHaveLength(1);
    const remove = await request(app).delete('/api/v1/users/me/avatar').set('Authorization', token);
    expect(remove.status).toBe(401);
  });
});
