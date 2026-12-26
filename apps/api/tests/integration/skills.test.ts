import { apiErrorSchema, apiSuccessSchema, skillListSchema } from '@devconnect/shared';
import { asc, eq } from 'drizzle-orm';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { db } from '../../src/db/client';
import { skills, users, userSkills } from '../../src/db/schema';
import { resetDatabase, withFailingWrites } from '../helpers/db';
import { accessTokenFor, createUser } from '../helpers/factories';

const app = createApp();
const skillListResponse = apiSuccessSchema(skillListSchema);

beforeEach(resetDatabase);

async function putSkills(userId: string, body: unknown) {
  return request(app)
    .put('/api/v1/users/me/skills')
    .set('Authorization', `Bearer ${await accessTokenFor(userId)}`)
    .send(body as object);
}

/** The user's skills as stored: slug and position, in position order. */
async function storedSkills(userId: string) {
  return db
    .select({ slug: skills.slug, position: userSkills.position })
    .from(userSkills)
    .innerJoin(skills, eq(skills.id, userSkills.skillId))
    .where(eq(userSkills.userId, userId))
    .orderBy(asc(userSkills.position));
}

async function vocabulary() {
  return db.select({ name: skills.name, slug: skills.slug }).from(skills).orderBy(asc(skills.slug));
}

describe('PUT /api/v1/users/me/skills', () => {
  it('needs an access token: 401 without one', async () => {
    const response = await request(app).put('/api/v1/users/me/skills').send({ skills: [] });

    expect(response.status).toBe(401);
  });

  it('answers 401 when the account behind a valid token no longer exists', async () => {
    const user = await createUser();
    await db.delete(users).where(eq(users.id, user.id));

    const response = await putSkills(user.id, { skills: ['Rust'] });

    expect(response.status).toBe(401);
    expect(apiErrorSchema.parse(response.body).error.code).toBe('UNAUTHENTICATED');
    expect(await vocabulary()).toEqual([]);
  });

  it('stores the list in the order given, at positions 0…n-1', async () => {
    const user = await createUser();

    const response = await putSkills(user.id, { skills: ['Rust', ' Node.js ', 'C'] });

    expect(response.status).toBe(200);
    expect(skillListResponse.parse(response.body).data.skills).toEqual([
      { name: 'Rust', slug: 'rust' },
      { name: 'Node.js', slug: 'node-js' },
      { name: 'C', slug: 'c' },
    ]);
    expect(await storedSkills(user.id)).toEqual([
      { slug: 'rust', position: 0 },
      { slug: 'node-js', position: 1 },
      { slug: 'c', position: 2 },
    ]);
  });

  it('reuses an existing skill, keeping its display name, and creates new ones', async () => {
    await db.insert(skills).values({ name: 'Node.js', slug: 'node-js' });
    const user = await createUser();

    const response = await putSkills(user.id, { skills: ['node.JS', 'Elixir'] });

    expect(skillListResponse.parse(response.body).data.skills).toEqual([
      { name: 'Node.js', slug: 'node-js' },
      { name: 'Elixir', slug: 'elixir' },
    ]);
    expect(await vocabulary()).toEqual([
      { name: 'Elixir', slug: 'elixir' },
      { name: 'Node.js', slug: 'node-js' },
    ]);
  });

  it('keeps C, C++ and C# as three different skills', async () => {
    const user = await createUser();

    const response = await putSkills(user.id, { skills: ['C', 'C++', 'C#'] });

    expect(response.status).toBe(200);
    expect((await vocabulary()).map((skill) => skill.slug)).toEqual([
      'c',
      'c-plus-plus',
      'c-sharp',
    ]);
  });

  it('reorders by replacing the list (no clash on the position index)', async () => {
    const user = await createUser();
    await putSkills(user.id, { skills: ['Go', 'Rust'] });

    const response = await putSkills(user.id, { skills: ['Rust', 'Go'] });

    expect(response.status).toBe(200);
    expect(await storedSkills(user.id)).toEqual([
      { slug: 'rust', position: 0 },
      { slug: 'go', position: 1 },
    ]);
  });

  it('clears the list with []', async () => {
    const user = await createUser();
    await putSkills(user.id, { skills: ['Go'] });

    const response = await putSkills(user.id, { skills: [] });

    expect(response.status).toBe(200);
    expect(await storedSkills(user.id)).toEqual([]);
  });

  it('answers 400 naming the index of a duplicate', async () => {
    const user = await createUser();

    const response = await putSkills(user.id, { skills: ['Go', 'C++', 'c++'] });

    expect(response.status).toBe(400);
    expect(apiErrorSchema.parse(response.body).error.details).toEqual([
      { path: 'skills.2', message: 'Already in the list as #2.' },
    ]);
  });

  it.each([
    ['more than 20 skills', { skills: Array.from({ length: 21 }, (_, i) => `Skill ${i}`) }],
    ['a name with no Latin letter or digit', { skills: ['日本語'] }],
    ['a bare array', ['Go']],
    ['an unknown key', { skills: ['Go'], extra: true }],
  ])('answers 400 for %s, changing nothing', async (_reason, body) => {
    const user = await createUser();
    await putSkills(user.id, { skills: ['Go'] });

    const response = await putSkills(user.id, body);

    expect(response.status).toBe(400);
    expect(await storedSkills(user.id)).toEqual([{ slug: 'go', position: 0 }]);
  });

  it('rolls everything back when a step fails: old list intact, no new vocabulary', async () => {
    const user = await createUser();
    await putSkills(user.id, { skills: ['Go'] });

    await withFailingWrites('user_skills', user.id, async () => {
      const response = await putSkills(user.id, { skills: ['Haskell', 'Rust'] });
      expect(response.status).toBe(500);
    });

    expect(await storedSkills(user.id)).toEqual([{ slug: 'go', position: 0 }]);
    expect((await vocabulary()).map((skill) => skill.slug)).toEqual(['go']);
  });

  it("changes only the caller's skills", async () => {
    const ada = await createUser();
    const other = await createUser();
    await putSkills(other.id, { skills: ['Go'] });

    await putSkills(ada.id, { skills: ['Rust'] });

    expect(await storedSkills(other.id)).toEqual([{ slug: 'go', position: 0 }]);
  });
});

describe('GET /api/v1/skills?query=', () => {
  beforeEach(async () => {
    await db.insert(skills).values([
      { name: 'TypeScript', slug: 'typescript' },
      { name: 'JavaScript', slug: 'javascript' },
      { name: 'Type Theory', slug: 'type-theory' },
      { name: 'Go', slug: 'go' },
      { name: 'Django', slug: 'django' },
      { name: '100% Uptime', slug: '100-uptime' },
      { name: '100 Days of Code', slug: '100-days-of-code' },
    ]);
  });

  async function search(query: string) {
    const response = await request(app).get('/api/v1/skills').query({ query });
    return {
      response,
      skills: response.status === 200 ? skillListResponse.parse(response.body).data.skills : [],
    };
  }

  it('is public and ranks the exact name, then prefixes, then the rest', async () => {
    const { response, skills: found } = await search('go');

    expect(response.status).toBe(200);
    expect(found.map((skill) => skill.name)).toEqual(['Go', 'Django']);
  });

  it('puts names starting with the query before names only containing it', async () => {
    await db.insert(skills).values({ name: 'Prototype Design', slug: 'prototype-design' });

    const { skills: found } = await search('type');

    const names = found.map((skill) => skill.name);
    expect(names.slice(0, 2).sort()).toEqual(['Type Theory', 'TypeScript']);
    expect(names[2]).toBe('Prototype Design');
  });

  it('treats % and _ as plain characters', async () => {
    const { skills: found } = await search('100%');
    expect(found.map((skill) => skill.name)).toEqual(['100% Uptime']);
  });

  it('returns at most 10 skills', async () => {
    await db
      .insert(skills)
      .values(Array.from({ length: 15 }, (_, i) => ({ name: `Lang ${i}`, slug: `lang-${i}` })));

    const { skills: found } = await search('lang');
    expect(found).toHaveLength(10);
  });

  it.each([
    ['a missing query', undefined],
    ['an empty query', '   '],
    ['a query over 40 characters', 'x'.repeat(41)],
  ])('answers 400 for %s', async (_reason, query) => {
    const call = request(app).get('/api/v1/skills');
    const response = await (query === undefined ? call : call.query({ query }));

    expect(response.status).toBe(400);
    expect(apiErrorSchema.parse(response.body).error.code).toBe('VALIDATION_ERROR');
  });
});
