import { Writable } from 'node:stream';
import { apiSuccessSchema, commentSchema } from '@devconnect/shared';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app';
import type * as LoggerModule from '../../src/lib/logger';
import { resetDatabase, resetRedis } from '../helpers/db';
import { accessTokenFor, createPost, createUser } from '../helpers/factories';

/**
 * Every log line the API writes while comments are written, replied to, refused and deleted, and
 * a post liked, at the most verbose level: none may contain what anyone wrote.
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
const commentResponse = apiSuccessSchema(commentSchema);

beforeEach(async () => {
  await Promise.all([resetDatabase(), resetRedis()]);
  lines.length = 0;
});

describe('logs of comments and likes', () => {
  it('contain the events with ids, lengths and flags, but never the content', async () => {
    const [author, ada] = [await createUser(), await createUser()];
    const post = await createPost(author.id);
    const authorToken = `Bearer ${await accessTokenFor(author.id)}`;
    const adaToken = `Bearer ${await accessTokenFor(ada.id)}`;
    const written = 'walrus-ember-41 a private comment';
    const replied = 'walrus-ember-52 a private reply';

    const created = await request(app)
      .post(`/api/v1/posts/${post.id}/comments`)
      .set('Authorization', adaToken)
      .send({ content: written });
    expect(created.status).toBe(201);
    const { id } = commentResponse.parse(created.body).data;
    const reply = await request(app)
      .post(`/api/v1/posts/${post.id}/comments`)
      .set('Authorization', authorToken)
      .send({ content: replied, parentId: id });
    expect(reply.status).toBe(201);
    // Refused writes log their request too.
    await request(app)
      .post(`/api/v1/posts/${post.id}/comments`)
      .set('Authorization', adaToken)
      .send({ content: 'walrus-ember-63 \u202e refused' });
    expect(
      (await request(app).put(`/api/v1/posts/${post.id}/like`).set('Authorization', adaToken))
        .status,
    ).toBe(201);
    await request(app).delete(`/api/v1/posts/${post.id}/like`).set('Authorization', adaToken);
    // The post's author deletes Ada's comment.
    expect(
      (await request(app).delete(`/api/v1/comments/${id}`).set('Authorization', authorToken))
        .status,
    ).toBe(204);

    const log = lines.join('');
    for (const secret of ['walrus-ember', 'private comment', 'private reply', 'refused']) {
      expect(log).not.toContain(secret);
    }
    for (const event of ['comment.created', 'comment.deleted', 'post.liked', 'post.unliked']) {
      expect(log).toContain(`"event":"${event}"`);
    }
    expect(log).toContain(`"length":${Array.from(written).length}`);
    expect(log).toContain(`"parentId":"${id}"`);
    expect(log).toContain('"parentId":null');
    expect(log).toContain('"byPostAuthor":true');
    expect(log).toContain('"changed":true');
  });
});
