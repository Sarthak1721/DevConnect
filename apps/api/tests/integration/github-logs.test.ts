import { Writable } from 'node:stream';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app';
import type * as LoggerModule from '../../src/lib/logger';
import { redis } from '../../src/lib/redis';
import { resetDatabase, resetRedis } from '../helpers/db';
import { accessTokenFor, createUser } from '../helpers/factories';
import { FakeGithub } from '../helpers/fake-github';
import { callback, expectOutcome, startLink } from '../helpers/github';

/**
 * Every log line the API writes while a link runs, at the most verbose level, with the
 * production logger's options (serializers, redaction): none may contain a secret of the flow.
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
const github = new FakeGithub();
const CLIENT_SECRET = 'integration_tests_only_not_a_real_secret';

beforeAll(() => github.start());
afterAll(() => github.stop());
beforeEach(async () => {
  await Promise.all([resetDatabase(), resetRedis()]);
  github.reset();
  github.addUser({ id: 101, login: 'ada-gh' }, [{ id: 1001, name: 'engine' }]);
  lines.length = 0;
});

/** The PKCE verifier of the one pending attempt, read from Redis (the test can see it; logs mustn't). */
async function pendingVerifier(): Promise<string> {
  const [key] = await redis.keys('gh:link:*');
  const raw = key === undefined ? null : await redis.get(key);
  const value: unknown = raw === null ? null : JSON.parse(raw);
  if (typeof value !== 'object' || value === null || !('verifier' in value)) {
    throw new Error('expected a pending link');
  }
  return String(value.verifier);
}

function expectNoneInLogs(secrets: string[]): void {
  const log = lines.join('');
  for (const secret of secrets) {
    expect(secret.length).toBeGreaterThan(10);
    expect(log).not.toContain(secret);
  }
}

describe('logs during a GitHub link', () => {
  it('contain the events, but never the code, state, verifier, cookie, token or client secret', async () => {
    const ada = await createUser();
    const { authorizeUrl, cookie } = await startLink(app, ada.id);
    const verifier = await pendingVerifier();
    const params = await github.authorize(authorizeUrl, 101);
    const code = params.get('code') ?? '';
    const state = params.get('state') ?? '';

    expectOutcome(await callback(app, params, cookie), 'linked');
    await request(app)
      .post('/api/v1/users/me/github/sync')
      .set('Authorization', `Bearer ${await accessTokenFor(ada.id)}`);

    const token = github.deletedGrants[0] ?? '';
    expectNoneInLogs([code, state, verifier, cookie, token, CLIENT_SECRET]);

    const log = lines.join('');
    for (const event of ['github.link_started', 'github.sync', 'github.linked']) {
      expect(log).toContain(`"event":"${event}"`);
    }
    expect(log).toContain('GET /api/v1/github/callback → 303');
  });

  it('stay clean when the link is denied or replayed', async () => {
    const ada = await createUser();
    const { authorizeUrl, cookie } = await startLink(app, ada.id);
    const params = await github.authorize(authorizeUrl, 101, { deny: true });
    const state = params.get('state') ?? '';

    expectOutcome(await callback(app, params, cookie), 'cancelled');
    // Replayed: GitHub's error parameter still says "denied"; the state is gone either way.
    expectOutcome(await callback(app, params, cookie), 'cancelled');

    expectNoneInLogs([state, cookie, CLIENT_SECRET]);
    expect(lines.join('')).toContain('"reason":"denied"');
  });
});
