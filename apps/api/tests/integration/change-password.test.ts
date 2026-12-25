import { apiErrorSchema, apiSuccessSchema, authSessionSchema } from '@devconnect/shared';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createApp } from '../../src/app';
import { db } from '../../src/db/client';
import { refreshTokens, users } from '../../src/db/schema';
import * as repo from '../../src/modules/auth/auth.repository';
import * as authService from '../../src/modules/auth/auth.service';
import { hashPassword, verifyPassword } from '../../src/modules/auth/password';
import { generateRefreshToken, hashRefreshToken } from '../../src/modules/auth/tokens';
import { resetDatabase, resetRedis } from '../helpers/db';
import { createUser } from '../helpers/factories';
import { FakePwned } from '../helpers/fake-pwned';
import { WEB_ORIGIN } from '../helpers/github';
import {
  cookieOf,
  NEW_PASSWORD,
  oldHashOf,
  PASSWORD,
  refreshStatus,
  signIn,
} from '../helpers/session';

const app = createApp();
const pwned = new FakePwned();

beforeAll(() => pwned.start());
afterAll(() => pwned.stop());
beforeEach(async () => {
  await resetDatabase();
  await resetRedis();
  pwned.reset();
});

/** Ada, with a real password, signed in. */
async function ada() {
  const user = await createUser({
    name: 'Ada Lovelace',
    username: 'ada',
    email: 'countess@example.com',
    passwordHash: await hashPassword(PASSWORD),
  });
  return { user, ...(await signIn(app, user.email)) };
}

const change = (authorization: string | null, body: object, origin = WEB_ORIGIN) => {
  const call = request(app).put('/api/v1/auth/password').set('Origin', origin);
  return (authorization === null ? call : call.set('Authorization', authorization)).send(body);
};

const storedUser = async (id: string) => {
  const [row] = await db.select().from(users).where(eq(users.id, id));
  if (!row) throw new Error('The user is gone');
  return row;
};

describe('PUT /api/v1/auth/password', () => {
  it('changes the password, ends every other session, and starts a new one here', async () => {
    const here = await ada();
    const elsewhere = await signIn(app, here.user.email);

    const response = await change(here.authorization, {
      currentPassword: PASSWORD,
      newPassword: NEW_PASSWORD,
    });

    expect(response.status).toBe(200);
    const { data } = apiSuccessSchema(authSessionSchema).parse(response.body);
    expect(data.user.username).toBe('ada');
    expect(await refreshStatus(app, cookieOf(response))).toBe(200);
    expect(await refreshStatus(app, elsewhere.refreshToken)).toBe(401);
    expect(await refreshStatus(app, here.refreshToken)).toBe(401);

    await expect(signIn(app, here.user.email)).rejects.toThrow('401');
    await signIn(app, here.user.email, NEW_PASSWORD);
    const after = await storedUser(here.user.id);
    expect(after.updatedAt.getTime()).toBeGreaterThan(here.user.updatedAt.getTime());
  });

  it("leaves other people's sessions alone", async () => {
    const { authorization } = await ada();
    const bob = await createUser({ passwordHash: await hashPassword(PASSWORD) });
    const bobs = await signIn(app, bob.email);
    const body = { currentPassword: PASSWORD, newPassword: NEW_PASSWORD };
    expect((await change(authorization, body)).status).toBe(200);
    expect(await refreshStatus(app, bobs.refreshToken)).toBe(200);
  });

  it('refuses a wrong current password at its field, and changes nothing', async () => {
    const { user, authorization, refreshToken } = await ada();
    pwned.leak(NEW_PASSWORD);
    const response = await change(authorization, {
      currentPassword: 'not the right password',
      newPassword: NEW_PASSWORD,
    });

    expect(response.status).toBe(401);
    expect(apiErrorSchema.parse(response.body)).toMatchObject({
      message: 'The password is incorrect.',
      error: {
        code: 'INVALID_CREDENTIALS',
        details: [{ path: 'currentPassword', message: "This isn't your current password." }],
      },
    });
    // Nobody else learns anything about the new password either: it wasn't even looked up.
    expect(pwned.asked).toEqual([]);
    expect((await storedUser(user.id)).passwordHash).toBe(user.passwordHash);
    expect(await refreshStatus(app, refreshToken)).toBe(200);
  });

  it.each([
    ['too short', 'short', 'Use at least 15 characters.'],
    ["built from the person's name", 'ada lovelace countess', /^Too easy to guess/],
    ['the current one', PASSWORD, "Choose a password you aren't using already."],
    ['the current one, typed with other characters', PASSWORD.replace('1', '１'), /already/],
    ['leaked', NEW_PASSWORD, /data breach/],
  ])('refuses a new password that is %s', async (_name, newPassword, message) => {
    const { user, authorization } = await ada();
    pwned.leak(NEW_PASSWORD);
    const response = await change(authorization, { currentPassword: PASSWORD, newPassword });

    expect(response.status).toBe(400);
    const { error } = apiErrorSchema.parse(response.body);
    expect(error.code).toBe('VALIDATION_ERROR');
    const [detail] = z
      .array(z.object({ path: z.string(), message: z.string() }))
      .length(1)
      .parse(error.details);
    expect(detail?.path).toBe('newPassword');
    expect(detail?.message).toMatch(message);
    expect((await storedUser(user.id)).passwordHash).toBe(user.passwordHash);
  });

  it('needs an access token and our own Origin', async () => {
    const { authorization } = await ada();
    const body = { currentPassword: PASSWORD, newPassword: NEW_PASSWORD };
    expect((await change(null, body)).status).toBe(401);
    expect((await change(authorization, body, 'https://evil.example')).status).toBe(403);
  });

  it('answers 401 when the account behind a valid token no longer exists', async () => {
    const { user, authorization } = await ada();
    await db.delete(users).where(eq(users.id, user.id));

    const response = await change(authorization, {
      currentPassword: PASSWORD,
      newPassword: NEW_PASSWORD,
    });

    expect(response.status).toBe(401);
    expect(apiErrorSchema.parse(response.body).error.code).toBe('UNAUTHENTICATED');
  });

  it('allows 10 attempts per 15 minutes; a form with a mistake costs none', async () => {
    const { authorization } = await ada();
    const wrong = { currentPassword: 'wrong', newPassword: NEW_PASSWORD };
    expect((await change(authorization, { currentPassword: 'wrong' })).status).toBe(400);
    for (let i = 0; i < 10; i += 1) expect((await change(authorization, wrong)).status).toBe(401);

    // Even the right one now.
    const refused = await change(authorization, { ...wrong, currentPassword: PASSWORD });
    expect(refused.status).toBe(429);
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
  });
});

describe('a password change and a sign-in at the same moment', () => {
  it('a sign-in that verified the old password waits for the change, and then gets nothing', async () => {
    const user = await createUser();
    const token = { userId: user.id, tokenHash: hashRefreshToken(generateRefreshToken()) };
    const stale = { ...token, verifiedHash: user.passwordHash, userAgent: null };

    let waiting: Promise<unknown> | undefined;
    await db.transaction(async (tx) => {
      expect(await repo.replacePasswordHash(tx, user.id, user.passwordHash, 'new-hash')).toBe(true);
      waiting = repo.startFamily(db, stale);
      await new Promise((resolve) => setTimeout(resolve, 100));
      await repo.endAllSessions(tx, user.id);
    });

    expect(await waiting).toBeUndefined();
    expect(await db.select().from(refreshTokens)).toEqual([]);
  });

  it('an upgrade of the old hash never writes it back over the new one', async () => {
    const user = await createUser();
    await repo.replacePasswordHash(db, user.id, user.passwordHash, 'changed');
    expect(await repo.replacePasswordHash(db, user.id, user.passwordHash, 'upgraded')).toBe(false);
    expect((await storedUser(user.id)).passwordHash).toBe('changed');
  });

  it('20 rounds: the change always succeeds, and no session of the old password survives', async () => {
    const passwordHash = await oldHashOf(PASSWORD); // so that the sign-in upgrades it
    for (let round = 0; round < 20; round += 1) {
      const user = await createUser({ passwordHash });
      const [changed, signedIn] = await Promise.all([
        authService.changePassword(
          user.id,
          { currentPassword: PASSWORD, newPassword: NEW_PASSWORD },
          null,
        ),
        authService.login({ email: user.email, password: PASSWORD }, null),
      ]);

      expect(changed.outcome).toBe('done');
      const { passwordHash: stored } = await storedUser(user.id);
      expect(await verifyPassword(stored, NEW_PASSWORD)).toBe(true);
      if (signedIn.ok) {
        const refreshed = await authService.refresh(signedIn.session.refreshToken, null);
        expect(refreshed.ok).toBe(false);
      }
    }
  }, 60_000);
});
