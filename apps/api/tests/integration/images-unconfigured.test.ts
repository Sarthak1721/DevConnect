import request from 'supertest';
import { beforeEach, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app';
import { redis } from '../../src/lib/redis';
import type * as ClientModule from '../../src/modules/images/cloudinary.client';
import { resetDatabase, resetRedis } from '../helpers/db';
import { accessTokenFor, createUser } from '../helpers/factories';
import { pictureFile } from '../helpers/images';

// A server without Cloudinary credentials, like a fresh local checkout.
vi.mock('../../src/modules/images/cloudinary.client', async (importOriginal) => ({
  ...(await importOriginal<typeof ClientModule>()),
  cloudinaryClientFromEnv: () => null,
}));

const app = createApp();
beforeEach(() => Promise.all([resetDatabase(), resetRedis()]));

it('answers 503 to uploads at no cost, and still removes a photo', async () => {
  const user = await createUser({
    avatarUrl: 'https://example.com/a.jpg',
    avatarPublicId: 'dev/avatars/a',
  });
  const token = `Bearer ${await accessTokenFor(user.id)}`;

  const upload = await request(app)
    .post('/api/v1/images')
    .set('Authorization', token)
    .set('Content-Type', 'image/jpeg')
    .send(await pictureFile());
  expect(upload.status).toBe(503);
  expect(upload.body).toMatchObject({ message: "Image upload isn't configured." });
  expect(await redis.keys('rl:image-upload:*')).toEqual([]);

  const removed = await request(app).delete('/api/v1/users/me/avatar').set('Authorization', token);
  expect(removed.status).toBe(200);
  expect(removed.body).toMatchObject({ data: { avatarUrl: null } });
});
