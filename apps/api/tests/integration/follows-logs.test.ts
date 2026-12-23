import { Writable } from 'node:stream';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app';
import { db } from '../../src/db/client';
import { findCounterDrift } from '../../src/db/counter-drift';
import type * as LoggerModule from '../../src/lib/logger';
import { resetDatabase, resetRedis } from '../helpers/db';
import { accessTokenFor, createUser } from '../helpers/factories';

/** The follow events, with the production logger's options: ids only, nothing about the people. */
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

afterEach(async () => {
  expect(await findCounterDrift(db)).toEqual([]);
});

describe('logs of a follow', () => {
  it('name both users by id only, and say whether anything changed', async () => {
    const ada = await createUser({ name: 'Zebra Quartz' });
    const linus = await createUser({ name: 'Private Person' });
    const token = `Bearer ${await accessTokenFor(ada.id)}`;
    const path = `/api/v1/users/${linus.username}/follow`;

    await request(app).put(path).set('Authorization', token);
    await request(app).put(path).set('Authorization', token);
    await request(app).delete(path).set('Authorization', token);

    const events = lines
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter((line) => typeof line.event === 'string');
    expect(events).toHaveLength(3);
    const ids = { userId: ada.id, followeeId: linus.id };
    expect(events[0]).toMatchObject({ event: 'user.followed', ...ids, changed: true });
    expect(events[1]).toMatchObject({ event: 'user.followed', ...ids, changed: false });
    expect(events[2]).toMatchObject({ event: 'user.unfollowed', ...ids, changed: true });
    // The event's own fields. (Its request context holds the URL, as every request's log does.)
    for (const event of events) {
      expect(event).not.toHaveProperty('username');
    }

    const log = lines.join('');
    for (const secret of [ada.email, linus.email, ada.name, linus.name, ada.username, token]) {
      expect(log).not.toContain(secret);
    }
  });
});
