import { apiErrorSchema } from '@devconnect/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { db } from '../../src/db/client';
import { users } from '../../src/db/schema';
import { resetDatabase, resetRedis } from '../helpers/db';
import { FakePwned } from '../helpers/fake-pwned';

const app = createApp();
const pwned = new FakePwned();
const PASSWORD = 'correct horse battery staple';

const register = () =>
  request(app)
    .post('/api/v1/auth/register')
    .set('Origin', 'http://localhost:3000')
    .send({ name: 'Ada', username: 'ada', email: 'ada@example.com', password: PASSWORD });

beforeAll(() => pwned.start());
afterAll(() => pwned.stop());
beforeEach(async () => {
  await resetDatabase();
  await resetRedis();
  pwned.reset();
});

describe('POST /auth/register with a leaked password', () => {
  it('is refused at the password field, and creates nothing', async () => {
    pwned.leak(PASSWORD, 42);
    const response = await register();

    expect(response.status).toBe(400);
    expect(apiErrorSchema.parse(response.body).error).toMatchObject({
      code: 'VALIDATION_ERROR',
      details: [
        {
          path: 'password',
          message:
            'This password has appeared in a data breach, so attackers try it first. Choose another one.',
        },
      ],
    });
    expect(await db.select().from(users)).toEqual([]);
  });

  it('accepts one that is only in the padding, or not at all', async () => {
    pwned.leak(PASSWORD, 0);
    expect((await register()).status).toBe(201);
    expect(pwned.asked).toHaveLength(1);
  });

  it('lets people sign up while the service is down', async () => {
    pwned.leak(PASSWORD);
    pwned.mode = 'down';
    expect((await register()).status).toBe(201);
  });

  it('waits 2 seconds for the whole answer, not longer', async () => {
    pwned.leak(PASSWORD);
    pwned.mode = 'slow';
    const started = performance.now();
    expect((await register()).status).toBe(201);
    const took = performance.now() - started;
    expect(took).toBeGreaterThan(1_900);
    expect(took).toBeLessThan(4_000);
  });
});
