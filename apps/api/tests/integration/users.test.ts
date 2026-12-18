import { apiErrorSchema, apiSuccessSchema, publicProfileSchema } from '@devconnect/shared';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createApp } from '../../src/app';
import { db } from '../../src/db/client';
import { profiles, skills, userSkills, users } from '../../src/db/schema';
import { resetDatabase } from '../helpers/db';
import { accessTokenFor, createUser } from '../helpers/factories';

const app = createApp();
const profileResponse = apiSuccessSchema(publicProfileSchema);

/** Exactly the keys the public profile may contain. Anything else is a leak. */
const PUBLIC_KEYS = [
  'avatarUrl',
  'bio',
  'education',
  'experience',
  'headline',
  'joinedAt',
  'location',
  'name',
  'portfolioUrl',
  'skills',
  'socialLinks',
  'username',
].sort();

beforeEach(resetDatabase);

/** The keys of the response's `data`, sorted, read before any schema strips unknown ones. */
function dataKeys(body: unknown): string[] {
  const { data } = z.object({ data: z.record(z.string(), z.unknown()) }).parse(body);
  return Object.keys(data).sort();
}

/** Ada, with a filled-in profile and three skills in a chosen order. */
async function createAda() {
  const ada = await createUser({
    username: 'ada',
    name: 'Ada Lovelace',
    email: 'ada@example.com',
    passwordHash: '$argon2id$v=19$m=19456,t=2,p=1$c2FsdA$aGFzaA',
  });
  await db
    .update(profiles)
    .set({
      headline: 'First programmer',
      bio: 'Notes on the\nAnalytical Engine.',
      location: 'London',
      portfolioUrl: 'https://example.com/ada',
      socialLinks: { github: 'https://github.com/ada' },
      experience: [
        { title: 'Analyst', company: 'Babbage & Co', startDate: '1842-01', endDate: null },
      ],
      education: [{ school: 'Home', degree: 'Mathematics', startYear: 1830, endYear: 1835 }],
    })
    .where(eq(profiles.userId, ada.id));
  const [rust, go, c] = await db
    .insert(skills)
    .values([
      { name: 'Rust', slug: 'rust' },
      { name: 'Go', slug: 'go' },
      { name: 'C', slug: 'c' },
    ])
    .returning();
  if (!rust || !go || !c) throw new Error('expected three skills');
  // Positions deliberately not in insertion order.
  await db.insert(userSkills).values([
    { userId: ada.id, skillId: rust.id, position: 2 },
    { userId: ada.id, skillId: go.id, position: 0 },
    { userId: ada.id, skillId: c.id, position: 1 },
  ]);
  return ada;
}

describe('GET /api/v1/users/:username', () => {
  it('returns the public profile, with exactly the public keys', async () => {
    const ada = await createAda();

    const response = await request(app).get('/api/v1/users/ada');

    expect(response.status).toBe(200);
    expect(dataKeys(response.body)).toEqual(PUBLIC_KEYS);
    const profile = profileResponse.parse(response.body).data;
    expect(profile).toEqual({
      username: 'ada',
      name: 'Ada Lovelace',
      avatarUrl: null,
      joinedAt: ada.createdAt.toISOString().slice(0, 10),
      headline: 'First programmer',
      bio: 'Notes on the\nAnalytical Engine.',
      location: 'London',
      portfolioUrl: 'https://example.com/ada',
      socialLinks: { github: 'https://github.com/ada' },
      experience: [
        { title: 'Analyst', company: 'Babbage & Co', startDate: '1842-01', endDate: null },
      ],
      education: [{ school: 'Home', degree: 'Mathematics', startYear: 1830, endYear: 1835 }],
      skills: [
        { name: 'Go', slug: 'go' },
        { name: 'C', slug: 'c' },
        { name: 'Rust', slug: 'rust' },
      ],
    });
  });

  it('never exposes the email, the password hash or the avatar public id', async () => {
    await createAda();

    const response = await request(app).get('/api/v1/users/ada');

    expect(response.text).not.toContain('ada@example.com');
    expect(response.text).not.toContain('argon2');
    expect(response.text).not.toMatch(/email|password|publicId/i);
  });

  it('ignores the case of the username', async () => {
    await createAda();

    const response = await request(app).get('/api/v1/users/ADA');

    expect(response.status).toBe(200);
    expect(profileResponse.parse(response.body).data.username).toBe('ada');
  });

  it.each(['nobody', 'ab', 'a'.repeat(31), 'bad_name', '-ada', 'me'])(
    'answers 404 NOT_FOUND for %j',
    async (username) => {
      await createAda();

      const response = await request(app).get(`/api/v1/users/${username}`);

      expect(response.status).toBe(404);
      expect(apiErrorSchema.parse(response.body).error.code).toBe('NOT_FOUND');
    },
  );

  it('still answers 200, with empty fields, when the profile row is missing', async () => {
    const user = await createUser({ username: 'lonely' });
    await db.delete(profiles).where(eq(profiles.userId, user.id));

    const response = await request(app).get('/api/v1/users/lonely');

    expect(response.status).toBe(200);
    expect(profileResponse.parse(response.body).data).toMatchObject({
      headline: null,
      bio: null,
      socialLinks: {},
      experience: [],
      education: [],
      skills: [],
    });
  });
});

describe('GET /api/v1/users/me/profile', () => {
  it('needs an access token: 401 without one', async () => {
    const response = await request(app).get('/api/v1/users/me/profile');

    expect(response.status).toBe(401);
    expect(apiErrorSchema.parse(response.body).error.code).toBe('UNAUTHENTICATED');
  });

  it("returns the caller's own profile, in the public shape", async () => {
    const ada = await createAda();

    const response = await request(app)
      .get('/api/v1/users/me/profile')
      .set('Authorization', `Bearer ${await accessTokenFor(ada.id)}`);

    expect(response.status).toBe(200);
    expect(dataKeys(response.body)).toEqual(PUBLIC_KEYS);
    expect(profileResponse.parse(response.body).data.username).toBe('ada');
  });

  it('answers 401 when the account behind a valid token no longer exists', async () => {
    const user = await createUser();
    const token = await accessTokenFor(user.id);
    await db.delete(users).where(eq(users.id, user.id));

    const response = await request(app)
      .get('/api/v1/users/me/profile')
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(401);
  });
});
