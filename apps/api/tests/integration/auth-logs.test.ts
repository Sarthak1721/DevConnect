import { createHash } from 'node:crypto';
import { Writable } from 'node:stream';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app';
import { db } from '../../src/db/client';
import { users } from '../../src/db/schema';
import type * as LoggerModule from '../../src/lib/logger';
import { redis } from '../../src/lib/redis';
import { resetDatabase, resetRedis } from '../helpers/db';
import { FakePwned } from '../helpers/fake-pwned';
import { WEB_ORIGIN } from '../helpers/github';
import { cookieOf, NEW_PASSWORD, PASSWORD } from '../helpers/session';

/**
 * Every line the API logs during an account's whole life, at the most verbose level and with the
 * production logger's options. None may contain a password, its hash, the five characters sent to Pwned
 * Passwords, a token, the email or an address.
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

const app = createApp();
const pwned = new FakePwned();
const EMAIL = 'countess-of-lovelace@example.com';
const LEAKED = 'zebra quartz violin 7c1e';
const ADDRESS = '203.0.113.77';
const sha1 = (value: string) => createHash('sha1').update(value).digest('hex').toUpperCase();

beforeAll(() => pwned.start());
afterAll(() => pwned.stop());
beforeEach(async () => {
  await Promise.all([resetDatabase(), resetRedis()]);
  pwned.reset();
  lines.length = 0;
});

describe("logs of an account's life", () => {
  it('contain the events and ids, and nothing secret or personal', async () => {
    const secrets = new Set([
      PASSWORD,
      NEW_PASSWORD,
      LEAKED,
      EMAIL,
      ADDRESS,
      '127.0.0.1',
      '$argon2',
    ]);
    for (const password of [PASSWORD, NEW_PASSWORD, LEAKED]) {
      secrets.add(sha1(password).slice(0, 5)).add(sha1(password).slice(5));
    }
    const api = request(app);
    let authorization = '';
    let cookie = '';

    const send = async (
      method: 'post' | 'put' | 'get',
      path: string,
      expected: number,
      body?: object,
    ) => {
      const response = await api[method](`/api/v1/auth/${path}`)
        .set({ Origin: WEB_ORIGIN, 'X-Forwarded-For': ADDRESS })
        .set(authorization ? { Authorization: authorization } : {})
        .set(cookie ? { Cookie: `dc_rt=${cookie}` } : {})
        .send(body);
      expect(response.status, `${method} ${path}`).toBe(expected);
      if (response.status < 300 && response.headers['set-cookie']) {
        cookie = cookieOf(response);
        if (cookie) secrets.add(cookie);
      }
      const { data } = response.body as { data?: { accessToken?: string } };
      if (data?.accessToken) {
        secrets.add(data.accessToken);
        authorization = `Bearer ${data.accessToken}`;
      }
    };

    const account = { name: 'Ada', username: 'ada', email: EMAIL };
    pwned.leak(LEAKED);
    await send('post', 'register', 400, { ...account, password: LEAKED });
    pwned.mode = 'down';
    await send('post', 'register', 201, { ...account, password: PASSWORD });
    pwned.mode = 'ok';
    const [user] = await db.select().from(users).where(eq(users.email, EMAIL));
    if (!user) throw new Error('No account');
    secrets.add(user.passwordHash);

    await send('post', 'login', 401, { email: EMAIL, password: NEW_PASSWORD });
    await send('post', 'login', 200, { email: EMAIL, password: PASSWORD });
    await send('post', 'refresh', 200);
    await send('get', 'me', 200);
    await send('put', 'password', 401, { currentPassword: LEAKED, newPassword: NEW_PASSWORD });
    await send('put', 'password', 400, { currentPassword: PASSWORD, newPassword: LEAKED });
    await send('put', 'password', 200, { currentPassword: PASSWORD, newPassword: NEW_PASSWORD });

    // Without Redis the limiter logs its error, too.
    const take = vi.spyOn(redis, 'takeFromBuckets').mockRejectedValue(new Error('Redis is down'));
    await send('post', 'delete-account', 401, { password: PASSWORD });
    await send('post', 'delete-account', 204, { password: NEW_PASSWORD });
    take.mockRestore();

    const log = lines.join('');
    for (const event of [
      'auth.registered',
      'auth.leak_check_unavailable',
      'auth.login_failed',
      'auth.logged_in',
      'auth.password_confirm_failed',
      'auth.password_changed',
      'auth.account_deleted',
    ]) {
      expect(log, event).toContain(`"event":"${event}"`);
    }
    expect(log).toContain(user.id);
    for (const secret of secrets) expect(log.includes(secret), secret.slice(0, 12)).toBe(false);
  });
});
