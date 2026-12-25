import { Writable } from 'node:stream';
import request from 'supertest';
import { beforeEach, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app';
import type * as LoggerModule from '../../src/lib/logger';
import { RATE_LIMITS } from '../../src/lib/rate-limit';
import { resetDatabase, resetRedis } from '../helpers/db';

/** What people search for is their own business: not one log line may hold it, at any level. */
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

beforeEach(async () => {
  await Promise.all([resetDatabase(), resetRedis()]);
  lines.length = 0;
});

it('never logs the search text: found nothing, refused, or over the limit', async () => {
  const search = (path: string, q: string) =>
    request(app).get(`/api/v1/search/${path}`).query({ q });
  for (const path of ['posts', 'people']) {
    expect((await search(path, 'zebraquartz')).status).toBe(200);
    expect((await search(path, `zebraquartz${'x'.repeat(100)}`)).status).toBe(400);
  }
  expect((await search('posts', '-zebraquartz')).status).toBe(400);
  expect((await search('people', 'zebraquartz@example.com')).status).toBe(400);
  for (let i = 0; i < RATE_LIMITS.searchPerIp.limit; i += 1) await search('posts', 'zebraquartz');
  expect((await search('people', 'zebraquartz')).status).toBe(429);

  const log = lines.join('');
  expect(lines.length).toBeGreaterThan(100);
  expect(log).toContain('/api/v1/search/posts');
  expect(log).not.toContain('zebraquartz');
});
