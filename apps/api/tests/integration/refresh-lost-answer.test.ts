import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../../src/db/client';
import { refreshTokens } from '../../src/db/schema';
import * as repo from '../../src/modules/auth/auth.repository';
import * as authService from '../../src/modules/auth/auth.service';
import { generateRefreshToken, hashRefreshToken } from '../../src/modules/auth/tokens';
import { resetDatabase, resetRedis } from '../helpers/db';
import { createUser } from '../helpers/factories';

// A refresh whose answer never arrives (docs/adr/0011): the API rotated the token, the browser still
// holds the old one. These tests call the service, not HTTP: most of them are about what several
// calls at the same moment do to the same rows.

beforeEach(async () => {
  await resetDatabase();
  await resetRedis();
});

/** A signed-in browser: a session with one unused token. */
async function startSession(userId?: string) {
  const owner = userId ?? (await createUser()).id;
  const token = generateRefreshToken();
  const familyId = randomUUID();
  await db.insert(refreshTokens).values({
    userId: owner,
    familyId,
    tokenHash: hashRefreshToken(token),
    expiresAt: sql`now() + interval '7 days'`,
    familyExpiresAt: sql`now() + interval '30 days'`,
  });
  return { userId: owner, familyId, token };
}

/** Lets time pass for a session: everything that happened to it moves into the past together. */
async function pass(familyId: string, seconds: number) {
  await db.execute(sql`
    update refresh_tokens
       set created_at = created_at - make_interval(secs => ${seconds}),
           rotated_at = rotated_at - make_interval(secs => ${seconds})
     where family_id = ${familyId}
  `);
}

const refresh = (token: string) => authService.refresh(token, null);

/** A refresh that must work: returns the new token. */
async function refreshed(token: string, via?: 'rotation' | 'grace' | 'lost_answer') {
  const result = await refresh(token);
  if (!result.ok) throw new Error(`The refresh was refused: ${result.reason}`);
  if (via) expect(result.via).toBe(via);
  return result.session.refreshToken;
}

async function reasonFor(token: string) {
  const result = await refresh(token);
  return result.ok ? `ok: ${result.via}` : result.reason;
}

const rowsOf = (familyId: string) =>
  db.select().from(refreshTokens).where(eq(refreshTokens.familyId, familyId));

describe('a lost refresh answer', () => {
  it('forgives one lost answer: the session goes on, and the lost token is retired', async () => {
    const { token: first, familyId } = await startSession();
    const lost = await refreshed(first);
    await pass(familyId, 60);

    const next = await refreshed(first, 'lost_answer');

    const rows = await rowsOf(familyId);
    const rowOf = (token: string) => rows.find((row) => row.tokenHash === hashRefreshToken(token));
    expect(rowOf(lost)?.retiredAt).not.toBeNull();
    expect(rowOf(next)?.retiredAt).toBeNull();
    expect(rowOf(first)?.replacedBy).toBe(rowOf(next)?.id);
    // And it stays an ordinary session afterwards.
    expect(await reasonFor(await refreshed(next, 'rotation'))).toBe('ok: rotation');
  });

  it('forgives one in the middle of a session: only what came after counts', async () => {
    const { token: first, familyId } = await startSession();
    const second = await refreshed(first);
    await pass(familyId, 60);
    await refreshed(second, 'rotation'); // this answer never arrives
    await pass(familyId, 60);

    // The first token was used too, but that was before the second one.
    await refreshed(second, 'lost_answer');
  });

  it("leaves the person's other device and everybody else alone", async () => {
    const { token, familyId, userId } = await startSession();
    await refreshed(token);
    await pass(familyId, 60);
    // Both signed in after the rotation, and neither has refreshed yet.
    const [otherDevice, stranger] = [await startSession(userId), await startSession()];

    await refreshed(token, 'lost_answer');

    await refreshed(otherDevice.token, 'rotation');
    await refreshed(stranger.token, 'rotation');
  });

  it('forgives four lost answers in a row', async () => {
    const { token, familyId } = await startSession();
    await refreshed(token);
    for (let i = 0; i < 4; i += 1) {
      await pass(familyId, 60);
      await refreshed(token, 'lost_answer');
    }
    const retired = (await rowsOf(familyId)).filter((row) => row.retiredAt !== null);
    expect(retired).toHaveLength(4);
  });

  it('gives a second tab a sibling right after a lost answer', async () => {
    const { token, familyId } = await startSession();
    await refreshed(token);
    await pass(familyId, 60);
    await refreshed(token, 'lost_answer');

    await refreshed(token, 'grace');
  });

  it('gives 20 requests with the old token at once a working token each', async () => {
    const { token, familyId } = await startSession();
    await refreshed(token);
    await pass(familyId, 60);

    const results = await Promise.all(Array.from({ length: 20 }, () => refresh(token)));

    const via = results.map((result) => (result.ok ? result.via : result.reason)).sort();
    expect(via).toEqual([...Array.from({ length: 19 }, () => 'grace'), 'lost_answer']);
    for (const result of results) {
      if (result.ok) await refreshed(result.session.refreshToken, 'rotation');
    }
  });

  it('ends the session when a retired token appears (the thief first)', async () => {
    const { token: stolen, familyId } = await startSession();
    const browser = await refreshed(stolen);
    await pass(familyId, 60);
    // The price of the rule: until the browser comes back, a stolen old token works.
    const thief = await refreshed(stolen, 'lost_answer');

    expect(await reasonFor(browser)).toBe('reused');
    expect(await reasonFor(thief)).toBe('revoked');
  });

  it('detects a thief who comes late: the browser has used its token', async () => {
    const { token: stolen, familyId } = await startSession();
    const browser = await refreshed(await refreshed(stolen));
    await pass(familyId, 60);

    expect(await reasonFor(stolen)).toBe('reused');
    expect(await reasonFor(browser)).toBe('revoked');
  });

  it("treats a lost answer past the token's own expiry as reuse", async () => {
    const { token, familyId } = await startSession();
    await refreshed(token);
    await pass(familyId, 60);
    await db
      .update(refreshTokens)
      .set({ expiresAt: sql`now() - interval '1 second'` })
      .where(eq(refreshTokens.tokenHash, hashRefreshToken(token)));

    expect(await reasonFor(token)).toBe('reused');
  });

  it('a sibling that waited counts as issued since the rotation', async () => {
    const { token, familyId } = await startSession();
    const sibling = generateRefreshToken();
    // This request starts first, but gets its turn only after another one has rotated the token.
    await db.transaction(async (tx) => {
      await tx.execute(sql`select 1`); // now() is fixed here
      await refreshed(token);
      const [row] = await rowsOf(familyId);
      await repo.issueInFamilyOf(tx, row?.id ?? '', {
        tokenHash: hashRefreshToken(sibling),
        userAgent: null,
      });
    });
    await refreshed(sibling); // the honest browser uses this one
    await pass(familyId, 60);

    expect(await reasonFor(token)).toBe('reused');
  });
});

// Each round is a race whose winner varies, so the assertions hold whoever wins. A deadlock would
// make one of the calls throw.
describe('several requests at the same moment', () => {
  const ROUNDS = 30;

  /** A session whose last answer was lost, with two unused tokens issued since. */
  async function lostTwice() {
    const { token, familyId, userId } = await startSession();
    const a = await refreshed(token);
    const b = await refreshed(token, 'grace');
    await pass(familyId, 60);
    return { token, a, b, familyId, userId };
  }

  it('two retired siblings at once cause no deadlock', async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const { token, a, b } = await lostTwice();
      await Promise.all([refresh(token), refresh(a), refresh(b), refresh(a), refresh(b)]);
    }
  });

  it('logout during a lost answer leaves no working token', async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const { token, a, b } = await lostTwice();
      const [result] = await Promise.all([refresh(token), authService.logout(token)]);
      if (result.ok) expect(await reasonFor(result.session.refreshToken)).toBe('revoked');
      expect(await reasonFor(a)).toBe('revoked');
      expect(await reasonFor(b)).toBe('revoked');
    }
  });

  it('logout-all during a lost answer leaves no working token, and counts sessions', async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const { token, userId } = await lostTwice();
      const other = await startSession(userId);
      const [result, ended, again] = await Promise.all([
        refresh(token),
        authService.logoutEverywhere(userId),
        authService.logoutEverywhere(userId),
      ]);
      if (result.ok) expect(await reasonFor(result.session.refreshToken)).toBe('revoked');
      expect(await reasonFor(other.token)).toBe('revoked');
      expect(Math.max(ended, again)).toBe(2);
    }
  });
});
