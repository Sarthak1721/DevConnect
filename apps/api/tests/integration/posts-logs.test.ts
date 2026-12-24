import { Writable } from 'node:stream';
import { apiSuccessSchema, postSchema } from '@devconnect/shared';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app';
import type * as LoggerModule from '../../src/lib/logger';
import { completeImage, reserveImage } from '../../src/modules/images/images.repository';
import { resetDatabase, resetRedis } from '../helpers/db';
import { accessTokenFor, createUser } from '../helpers/factories';

/**
 * Every log line the API writes while a post is created, edited and deleted, at the most verbose
 * level, with the production logger's options: none may contain what the author wrote.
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

beforeEach(async () => {
  await Promise.all([resetDatabase(), resetRedis()]);
  lines.length = 0;
});

describe("logs of a post's life", () => {
  it('contain the events with ids and lengths, but never the content', async () => {
    const ada = await createUser();
    const token = `Bearer ${await accessTokenFor(ada.id)}`;
    const written = 'zebra-quartz-7c1e first words of a private thought';
    const rewritten = 'zebra-quartz-9a11 second words, edited';

    const created = await request(app)
      .post('/api/v1/posts')
      .set('Authorization', token)
      .send({ content: written });
    expect(created.status).toBe(201);
    const { id } = apiSuccessSchema(postSchema).parse(created.body).data;

    const edited = await request(app)
      .patch(`/api/v1/posts/${id}`)
      .set('Authorization', token)
      .send({ content: rewritten, expectedEditedAt: null });
    expect(edited.status).toBe(200);
    // An image and its description: used, then refused because it's used already.
    const described = 'zebra-quartz-3b7d what the picture shows';
    const imageId = await reserveImage('dev/posts/logs-test', ada.id);
    await completeImage(imageId, { url: 'https://example.com/a.jpg', width: 8, height: 8 });
    for (const status of [201, 400]) {
      const response = await request(app)
        .post('/api/v1/posts')
        .set('Authorization', token)
        .send({ content: written, image: { uploadId: imageId, alt: described } });
      expect(response.status).toBe(status);
    }
    // A stale save, so the conflict path logs too.
    await request(app)
      .patch(`/api/v1/posts/${id}`)
      .set('Authorization', token)
      .send({ content: written, expectedEditedAt: null });
    expect(
      (await request(app).delete(`/api/v1/posts/${id}`).set('Authorization', token)).status,
    ).toBe(204);

    const log = lines.join('');
    for (const secret of ['zebra-quartz', 'private thought', 'second words']) {
      expect(log).not.toContain(secret);
    }
    for (const event of ['post.created', 'post.edited', 'post.edit_conflict', 'post.deleted']) {
      expect(log).toContain(`"event":"${event}"`);
    }
    expect(log).toContain(`"length":${Array.from(written).length}`);
  });
});
