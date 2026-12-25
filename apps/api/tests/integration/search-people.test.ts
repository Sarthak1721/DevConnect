import {
  apiErrorSchema,
  apiSuccessSchema,
  encodeCursorText,
  type FoundPerson,
  foundPersonSchema,
  listMetaSchema,
  slugify,
} from '@devconnect/shared';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createApp } from '../../src/app';
import { db } from '../../src/db/client';
import { profiles, skills, type users, userSkills } from '../../src/db/schema';
import { RATE_LIMITS } from '../../src/lib/rate-limit';
import { searchPeopleQuery } from '../../src/modules/search/people.repository';
import { resetDatabase, resetRedis } from '../helpers/db';
import { createUser } from '../helpers/factories';

const app = createApp();
const listResponse = apiSuccessSchema(z.array(foundPersonSchema)).extend({ meta: listMetaSchema });

beforeEach(async () => {
  await Promise.all([resetDatabase(), resetRedis()]);
});

function get(query: Record<string, string>) {
  return request(app).get('/api/v1/search/people').query(query);
}

async function page(query: Record<string, string>) {
  const response = await get(query);
  expect(response.status, JSON.stringify(query)).toBe(200);
  return listResponse.parse(response.body);
}

const names = (list: FoundPerson[]) => list.map((person) => person.name);
const found = async (q: string) => names((await page({ q })).data);

async function person(
  name: string,
  skillNames: string[] = [],
  overrides: Partial<typeof users.$inferInsert> = {},
) {
  const username = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  const user = await createUser({ name, ...(username.length >= 3 && { username }), ...overrides });
  for (const [position, skill] of skillNames.entries()) {
    const slug = slugify(skill);
    await db.insert(skills).values({ name: skill, slug }).onConflictDoNothing();
    const [row] = await db.select().from(skills).where(eq(skills.slug, slug));
    if (!row) throw new Error('No skill');
    await db.insert(userSkills).values({ userId: user.id, skillId: row.id, position });
  }
  return user;
}

describe('GET /search/people: who is found', () => {
  it.each([
    ['sharthak', 'Sarthak Iyer'],
    ['kankrej', 'Rohan Kankarej'],
    ['aditiya', 'Aditya Rao'],
    ['venkatsh', 'Meera Venkatesh'],
    ['PRIYA', 'Priya Nair'],
    ['priya nair', 'Priya Nair'],
    ['nair priya', 'Priya Nair'],
    ['priy', 'Priya Nair'],
  ])('%s finds %s', async (q, name) => {
    for (const other of ['Sarthak Iyer', 'Rohan Kankarej', 'Aditya Rao', 'Meera Venkatesh']) {
      await person(other);
    }
    await person('Priya Nair');
    expect(await found(q)).toEqual([name]);
  });

  it('finds a skill despite a typo', async () => {
    await person('Lena Wolf', ['Raspberry Pi']);
    expect(await found('rasberry')).toEqual(['Lena Wolf']);
  });

  it("doesn't take one letter for a name", async () => {
    await person('Chandra Bose', ['Go']);
    await person('Asha Rao', ['C']);
    expect(await found('c')).toEqual(['Asha Rao']);
    expect(await found('a')).toEqual([]);
  });

  it('keeps C, C++, C# and Embedded C apart', async () => {
    await person('Mina Park', ['C'], { username: 'one' });
    await person('Omar Diaz', ['C++'], { username: 'two' });
    await person('Lena Wolf', ['C#'], { username: 'three' });
    await person('Hugo Lind', ['Embedded C'], { username: 'four' });
    expect(await found('c++')).toEqual(['Omar Diaz']);
    expect(await found('c#')).toEqual(['Lena Wolf']);
    expect(await found('embedded c')).toEqual(['Hugo Lind']);
    expect(await found('java')).toEqual([]);
  });

  it('keeps Java apart from JavaScript, however either is written', async () => {
    await person('Jay Island', ['Java'], { username: 'one' });
    await person('Sky Web', ['JavaScript'], { username: 'two' });
    expect(await found('java')).toEqual(['Jay Island']);
    expect(await found('java script')).toEqual(['Sky Web']);
  });

  it('wants every word, a name and a skill in any mix', async () => {
    await person('Priya Nair', ['C++']);
    await person('Priya Menon', ['C']);
    await person('Asha Rao', ['React Native', 'Python']);
    await person('Kabir Shah', ['React', 'Python']);
    expect(await found('priya c++')).toEqual(['Priya Nair']);
    expect(await found('react native python')).toEqual(['Asha Rao']);
    expect(await found('priya python')).toEqual([]);
  });

  it('keeps a name in another script as a word of its own', async () => {
    await person('प्रिया', ['React'], { username: 'one' });
    await person('Kabir Shah', ['React']);
    expect(await found('प्रिया react')).toEqual(['प्रिया']);
  });

  it('finds both rows of one skill written in two ways', async () => {
    await person('Asha Rao', ['Node.js']);
    await person('Kabir Shah', ['NodeJS']);
    for (const q of ['nodejs', 'node.js', 'Node JS']) {
      expect((await found(q)).sort(), q).toEqual(['Asha Rao', 'Kabir Shah']);
    }
  });

  it("doesn't search headline, bio or location", async () => {
    const user = await person('Asha Rao');
    await db
      .update(profiles)
      .set({ headline: 'Gardener', bio: 'Likes sailing', location: 'Pune' })
      .where(eq(profiles.userId, user.id));
    for (const q of ['gardener', 'sailing', 'pune']) expect(await found(q)).toEqual([]);
  });
});

describe('GET /search/people: order', () => {
  it('puts the exact username first, with or without "@"', async () => {
    await person('Ada One', [], { username: 'ada-lovelace', followerCount: 90 });
    await person('Ada Two', [], { username: 'ada', followerCount: 0 });
    expect(await found('@ada')).toEqual(['Ada Two', 'Ada One']);
    expect(await found('ADA')).toEqual(['Ada Two', 'Ada One']);
  });

  it("puts the skill's people before somebody with that name", async () => {
    await person('Ruby Rao', [], { followerCount: 50 });
    await person('Meera Das', ['Ruby'], { followerCount: 5 });
    expect(await found('ruby')).toEqual(['Meera Das', 'Ruby Rao']);
  });

  it('then goes by followers, then by username', async () => {
    await person('Priya A', [], { username: 'priya-a', followerCount: 1 });
    await person('Priya B', [], { username: 'priya-b', followerCount: 9 });
    await person('Priya C', [], { username: 'priya-c', followerCount: 1 });
    expect(await found('priya')).toEqual(['Priya B', 'Priya C', 'Priya A']);
  });
});

describe('GET /search/people: the answer', () => {
  it('shows at most 5 skills, the ones searched for first', async () => {
    const own = ['Go', 'Rust', 'Docker', 'Redis', 'Linux', 'AWS', 'Python'];
    const user = await person('Asha Rao', own, {
      avatarUrl: 'https://example.com/a.png',
      avatarPublicId: 'test/a',
    });
    await db.update(profiles).set({ headline: 'Engineer' }).where(eq(profiles.userId, user.id));
    const response = await get({ q: 'asha python' });
    expect(response.body).toEqual({
      success: true,
      data: [
        {
          username: 'asha-rao',
          name: 'Asha Rao',
          headline: 'Engineer',
          avatarUrl: 'https://example.com/a.png',
          skills: ['Python', 'Go', 'Rust', 'Docker', 'Redis'],
        },
      ],
      meta: { nextCursor: null },
    });
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.text).not.toContain(user.id);
    expect(response.text).not.toContain(user.email);
  });

  it('walks every match once, in one order', async () => {
    for (let i = 0; i < 30; i += 1) {
      await person(`Priya Number${i}`, [], { username: `priya-${i}`, followerCount: i % 3 });
    }
    const all = (await page({ q: 'priya', limit: '50' })).data.map((one) => one.username);
    expect(all).toHaveLength(30);
    const walked: string[] = [];
    let cursor: string | null = null;
    do {
      const body: z.output<typeof listResponse> = await page({
        q: 'priya',
        limit: '7',
        ...(cursor && { cursor }),
      });
      walked.push(...body.data.map((one) => one.username));
      cursor = body.meta.nextCursor;
    } while (cursor !== null);
    expect(walked).toEqual(all);
  });

  it('ends with nextCursor null when the last page is exactly full', async () => {
    for (let i = 0; i < 4; i += 1) await person(`Priya Number${i}`);

    const first = await page({ q: 'priya', limit: '2' });
    const last = await page({ q: 'priya', limit: '2', cursor: first.meta.nextCursor ?? '' });

    expect(last.data).toHaveLength(2);
    expect(last.meta.nextCursor).toBeNull();
  });
});

describe('GET /search/people: limits', () => {
  async function refusal(query: Record<string, string>) {
    const response = await get(query);
    expect(response.status, JSON.stringify(query)).toBe(400);
    return apiErrorSchema.parse(response.body).error;
  }

  it('explains what it cannot search, without counting it', async () => {
    const email = "Email addresses can't be searched. Use a name, a username or a skill.";
    expect(await refusal({ q: 'asha@example.com' })).toMatchObject({
      code: 'VALIDATION_ERROR',
      details: [{ path: 'q', message: email }],
    });
    expect(await refusal({ q: '!!!' })).toMatchObject({
      details: [{ path: 'q', message: 'Use at least one letter or digit.' }],
    });
    await refusal({ q: ' ' });
    for (const parts of [
      ['2147483648', '1', 'ada'],
      ['1', '2147483648', 'ada'],
      ['1', '1', 'ADA'],
    ]) {
      await refusal({ q: 'ada', cursor: encodeCursorText(parts) });
    }
    const { limit } = RATE_LIMITS.searchPerIp;
    for (let i = 0; i < limit; i += 1) expect((await get({ q: 'ada' })).status).toBe(200);
  });

  it('takes at most 6 words, except as the name of a skill', async () => {
    expect(await refusal({ q: 'q w x y z v u' })).toMatchObject({
      details: [{ path: 'q', message: 'Search for people with at most 6 words.' }],
    });
    await person('Asha Rao', ['A B C D E F G']);
    expect(await found('a b c d e f g')).toEqual(['Asha Rao']);
  });

  it('refuses the 101st search, posts and people together', async () => {
    const search = (path: string) => request(app).get(`/api/v1/search/${path}`).query({ q: 'ada' });
    for (let i = 0; i < RATE_LIMITS.searchPerIp.limit / 2; i += 1) {
      expect((await search('posts')).status).toBe(200);
      expect((await search('people')).status).toBe(200);
    }
    for (const path of ['posts', 'people']) {
      const response = await search(path);
      expect(response.status).toBe(429);
      expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
    }
  });

  it('can use the trigram indexes', async () => {
    const query = searchPeopleQuery(
      'sharthak',
      [{ word: 'sharthak', key: 'sharthak', exact: false }],
      undefined,
      21,
    );
    const plan = await db.transaction(async (tx) => {
      // The test tables are tiny, so Postgres would rightly read them whole.
      await tx.execute(sql`set local enable_seqscan = off`);
      const { rows } = await tx.execute<{ 'QUERY PLAN': string }>(
        sql`explain (costs off) ${query}`,
      );
      return rows.map((row) => row['QUERY PLAN']).join('\n');
    });
    for (const index of [
      'users_name_trgm_idx',
      'users_username_trgm_idx',
      'skills_name_trgm_idx',
    ]) {
      expect(plan).toContain(index);
    }
  });
});
