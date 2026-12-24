import {
  apiErrorSchema,
  apiSuccessSchema,
  encodeCursorText,
  encodePostSearchCursor,
  listMetaSchema,
  type Post,
  postSchema,
} from '@devconnect/shared';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createApp } from '../../src/app';
import { db } from '../../src/db/client';
import { posts } from '../../src/db/schema';
import { RATE_LIMITS } from '../../src/lib/rate-limit';
import { resetDatabase, resetRedis } from '../helpers/db';
import { accessTokenFor, createPost, createUser } from '../helpers/factories';

const app = createApp();
const listResponse = apiSuccessSchema(z.array(postSchema)).extend({ meta: listMetaSchema });
const TOO_GENERAL =
  "Add a more specific word. Very common words, or only words to leave out, can't be searched.";

let authorId: string;

beforeEach(async () => {
  await Promise.all([resetDatabase(), resetRedis()]);
  authorId = (await createUser()).id;
});

function get(query: Record<string, string>) {
  return request(app).get('/api/v1/search/posts').query(query);
}

async function page(query: Record<string, string>) {
  const response = await get(query);
  expect(response.status, JSON.stringify(query)).toBe(200);
  return listResponse.parse(response.body);
}

const contents = (list: Post[]) => list.map((post) => post.content);
const found = async (q: string, sort = 'best') => contents((await page({ q, sort })).data);

async function refusal(query: { q?: string; sort?: string; limit?: string; cursor?: string }) {
  const response = await request(app).get('/api/v1/search/posts').query(query);
  expect(response.status, JSON.stringify(query)).toBe(400);
  return apiErrorSchema.parse(response.body).error;
}

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);

describe('GET /search/posts: words', () => {
  it.each([
    ['node', 'Learning Node.js'],
    ['node.js', 'Learning Node.js'],
    ['nodejs', 'Learning Node.js'],
    ['NodeJS', 'Learning Node.js'],
    ['#nodejs', 'Learning Node.js'],
    ['next.js', 'Weekend with #nextjs'],
    ['c++', 'Templates again #cpp'],
    ['c#', 'C# records are neat'],
    ['ci', 'Our CI/CD is green'],
    ['docker-compose', 'A docker compose file'],
    ['docker compose', 'A docker-compose file'],
    ['config', 'Edit next.config.ts first'],
    [
      'https://example.com/a/b-c?x=1&y=2',
      'Read https://example.com/a/b-c?x=1&y=2 before you start',
    ],
    ['run benchmark', 'Still running benchmarks'],
    ['"row level security"', 'Trying row level security today'],
    ['svelte or react', 'React on Deno'],
    ['react -node.js', 'React on Deno'],
  ])('%s finds "%s"', async (q, content) => {
    await createPost(authorId, { content });
    expect(await found(q)).toEqual([content]);
    expect(await found(q, 'newest')).toEqual([content]);
  });

  it.each([
    ['c', 'C++ templates'],
    ['c++', 'C# records'],
    ['node.js', 'A list node, written in JS'],
    ['react -node.js', 'React on Node.js'],
    ['typesc', 'TypeScript'],
    ['"row level security"', 'Security at the level of a row'],
    ['react postgres', 'React only'],
  ])('%s does not find "%s"', async (q, content) => {
    await createPost(authorId, { content });
    expect(await found(q)).toEqual([]);
  });

  it.each([
    "'; drop table posts; --",
    'a & | ! ( ) <-> :* b',
    '100% "unclosed react',
    'react OR',
    '한국어 日本語',
  ])('takes odd input as plain words: %s', async (q) => {
    expect((await get({ q })).status).toBe(200);
  });

  it.each(['the', '-react', 'the -react', '!!!', '\\', "'", '"', '""', '🎉', 'or or or'])(
    'asks for a more specific word: %s',
    async (q) => {
      await createPost(authorId, { content: 'the React post' });
      expect(await refusal({ q })).toMatchObject({
        code: 'VALIDATION_ERROR',
        details: [{ path: 'q', message: TOO_GENERAL }],
      });
      expect((await get({ q, sort: 'newest' })).status).toBe(400);
    },
  );

  it('finds an edited post by its new words only', async () => {
    const post = await createPost(authorId, { content: 'All about Svelte' });
    await db.update(posts).set({ content: 'All about Rust' }).where(eq(posts.id, post.id));
    expect(await found('svelte')).toEqual([]);
    expect(await found('rust')).toEqual(['All about Rust']);
  });
});

describe('GET /search/posts: order', () => {
  it('puts more mentions first, and the newest first among equals', async () => {
    await createPost(authorId, { content: 'react react react react', createdAt: minutesAgo(50) });
    await createPost(authorId, { content: 'react older', createdAt: minutesAgo(40) });
    await createPost(authorId, { content: 'react newer', createdAt: minutesAgo(30) });
    expect(await found('react')).toEqual(['react react react react', 'react newer', 'react older']);
    expect(await found('react', 'newest')).toEqual([
      'react newer',
      'react older',
      'react react react react',
    ]);
  });

  it('still ranks by mentions when a word is left out', async () => {
    // ts_rank gives every post 0 for "react & !api", which would leave only the date.
    await createPost(authorId, { content: 'react react react react', createdAt: minutesAgo(50) });
    await createPost(authorId, { content: 'react once', createdAt: minutesAgo(30) });
    await createPost(authorId, { content: 'react react react api', createdAt: minutesAgo(20) });
    expect(await found('react -api')).toEqual(['react react react react', 'react once']);
  });

  it('puts words side by side before words far apart', async () => {
    const apart = `react ${'filler '.repeat(30)}hooks`;
    await createPost(authorId, { content: 'react hooks', createdAt: minutesAgo(50) });
    await createPost(authorId, { content: apart, createdAt: minutesAgo(30) });
    expect(await found('react hooks')).toEqual(['react hooks', apart]);
  });
});

describe('GET /search/posts: pages', () => {
  /** 40 matches with few different scores and several equal times, among posts that don't match. */
  async function createMany(): Promise<void> {
    const times = [1, 2, 2, 2, 3, 4, 4, 5].map(minutesAgo);
    for (let i = 0; i < 40; i += 1) {
      await createPost(authorId, {
        content: `${'postgres '.repeat(1 + (i % 3))}number ${i}`,
        createdAt: times[i % times.length],
      });
      if (i % 4 === 0) await createPost(authorId, { content: `unrelated ${i}` });
    }
  }

  it.each(['best', 'newest'])(
    'walks every match once, in one order (%s), also while a new match is posted',
    async (sort) => {
      await createMany();
      const all = (await page({ q: 'postgres', sort, limit: '50' })).data.map((post) => post.id);
      expect(all).toHaveLength(40);

      const walked: string[] = [];
      let cursor: string | null = null;
      do {
        const body: z.output<typeof listResponse> = await page({
          q: 'postgres',
          sort,
          limit: '7',
          ...(cursor && { cursor }),
        });
        walked.push(...body.data.map((post) => post.id));
        cursor = body.meta.nextCursor;
        // Better and newer than everything: it belongs on the first page, which has been read.
        if (walked.length === 7) await createPost(authorId, { content: 'postgres '.repeat(20) });
      } while (cursor !== null);
      expect(walked).toEqual(all);
    },
  );

  it('answers exactly the Post fields, without the score', async () => {
    const createdAt = new Date('2026-12-20T09:30:00.123Z');
    const author = await createUser({ username: 'ada', name: 'Ada' });
    const post = await createPost(author.id, { content: 'React', createdAt });
    expect((await get({ q: 'react' })).body).toEqual({
      success: true,
      data: [
        {
          id: post.id,
          author: { username: 'ada', name: 'Ada', avatarUrl: null },
          content: 'React',
          image: null,
          createdAt: '2026-12-20T09:30:00.123Z',
          editedAt: null,
          likeCount: 0,
          commentCount: 0,
        },
      ],
      meta: { nextCursor: null },
    });
    expect((await get({ q: 'nobodywrotethis' })).body).toEqual({
      success: true,
      data: [],
      meta: { nextCursor: null },
    });
  });

  it('never answers a made-up cursor with a 500', async () => {
    await createPost(authorId, { content: 'React' });
    const id = '01953f2a-7c1e-7b40-9a11-3c5d2e8f4a10';
    const at = '2026-12-24T09:30:00.123Z';
    for (const parts of [
      ['2147483648', at, id],
      ['1', '0000-01-01T00:00:00.000Z', id],
      ['1', at, 'x'],
    ]) {
      expect(await refusal({ q: 'react', cursor: encodeCursorText(parts) })).toMatchObject({
        details: [{ path: 'cursor' }],
      });
    }
    const largest = encodePostSearchCursor({ score: 2147483647, createdAt: at, id });
    expect(contents((await page({ q: 'react', cursor: largest })).data)).toEqual(['React']);
    await refusal({ q: 'react', sort: 'newest', cursor: largest });
  });
});

describe('GET /search/posts: limits', () => {
  it('refuses a bad search without counting it', async () => {
    for (const query of [{}, { q: ' ' }, { q: 'x'.repeat(101) }, { q: 'a\u0000b' }]) {
      expect(await refusal(query)).toMatchObject({ details: [{ path: 'q' }] });
    }
    await refusal({ q: 'react', sort: 'oldest' });
    await refusal({ q: 'react', limit: '51' });
    const { limit } = RATE_LIMITS.searchPerIp;
    for (let i = 0; i < limit; i += 1) expect((await get({ q: 'react' })).status).toBe(200);
  });

  it('is public and never cached', async () => {
    const response = await get({ q: 'react' });
    expect(response.headers['cache-control']).toBe('no-store');
    const token = await accessTokenFor(authorId);
    const signedIn = await get({ q: 'react' }).set('Authorization', `Bearer ${token}`);
    expect(signedIn.body).toEqual(response.body);
  });

  it('starts no scan when there is nothing to look for', async () => {
    const { rows } = await db.execute<{ 'QUERY PLAN': string }>(sql`
      explain (costs off) select id from posts
       where querytree(websearch_to_tsquery('english', search_text(${'-react'}))) not in ('', 'T')
         and search_vector @@ websearch_to_tsquery('english', search_text(${'-react'}))`);
    const plan = rows.map((row) => row['QUERY PLAN']).join('\n');
    expect(plan).toContain('One-Time Filter: false');
    expect(plan).not.toContain('Scan');
  });
});
