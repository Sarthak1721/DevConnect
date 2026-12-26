import { apiErrorSchema, apiSuccessSchema, publicProfileSchema } from '@devconnect/shared';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createApp } from '../../src/app';
import { db } from '../../src/db/client';
import { profiles, skills, userSkills, users } from '../../src/db/schema';
import { resetDatabase, withFailingWrites } from '../helpers/db';
import { accessTokenFor, createUser } from '../helpers/factories';

const app = createApp();
const profileResponse = apiSuccessSchema(publicProfileSchema);

/** Exactly the keys the public profile may contain. Anything else is a leak. */
const PUBLIC_KEYS = [
  'avatarUrl',
  'bio',
  'education',
  'experience',
  'followerCount',
  'followingCount',
  'github',
  'headline',
  'joinedAt',
  'location',
  'name',
  'portfolioUrl',
  'postCount',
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
      followerCount: 0,
      followingCount: 0,
      postCount: 0,
      // The free-text socialLinks.github above is unverified; this is the linked account.
      github: null,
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
    expect(dataKeys(response.body)).toEqual([...PUBLIC_KEYS, 'hasOwnAvatar'].sort());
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

describe('PATCH /api/v1/users/me/profile', () => {
  async function patch(userId: string, body: unknown) {
    return request(app)
      .patch('/api/v1/users/me/profile')
      .set('Authorization', `Bearer ${await accessTokenFor(userId)}`)
      .send(body as object);
  }

  async function profileRow(userId: string) {
    const [row] = await db.select().from(profiles).where(eq(profiles.userId, userId));
    return row;
  }

  it('needs an access token: 401 without one', async () => {
    const response = await request(app).patch('/api/v1/users/me/profile').send({ bio: 'x' });

    expect(response.status).toBe(401);
  });

  it('changes only the fields sent, and returns the updated profile', async () => {
    const ada = await createAda();

    const response = await patch(ada.id, { headline: '  Poet of numbers  ' });

    expect(response.status).toBe(200);
    const profile = profileResponse.parse(response.body).data;
    expect(profile.headline).toBe('Poet of numbers');
    expect(profile.bio).toBe('Notes on the\nAnalytical Engine.'); // untouched
    expect(profile.location).toBe('London'); // untouched
  });

  it('clears nullable fields with null or empty text', async () => {
    const ada = await createAda();

    const response = await patch(ada.id, { bio: null, location: '   ', portfolioUrl: '' });

    expect(response.status).toBe(200);
    expect(await profileRow(ada.id)).toMatchObject({
      bio: null,
      location: null,
      portfolioUrl: null,
    });
  });

  it('replaces arrays and objects, storing experience and education sorted', async () => {
    const ada = await createAda();
    const experience = [
      { title: 'Intern', company: 'A', startDate: '2019-06', endDate: '2019-09' },
      { title: 'Engineer', company: 'B', startDate: '2021-01', endDate: '2023-05' },
      { title: 'Lead', company: 'C', startDate: '2023-06', endDate: null },
    ];
    const education = [
      { school: 'School', degree: 'Diploma', startYear: 2010, endYear: 2014 },
      { school: 'University', degree: 'MSc', startYear: 2024, endYear: null },
    ];

    const response = await patch(ada.id, {
      experience,
      education,
      socialLinks: { linkedin: 'HTTPS://www.LinkedIn.com/in/ada', github: '' },
    });

    expect(response.status).toBe(200);
    const row = await profileRow(ada.id);
    expect(row?.experience.map((entry) => entry.title)).toEqual(['Lead', 'Engineer', 'Intern']);
    expect(row?.education.map((entry) => entry.school)).toEqual(['University', 'School']);
    // The whole object is replaced (github is gone), and links are stored in canonical form.
    expect(row?.socialLinks).toEqual({ linkedin: 'https://www.linkedin.com/in/ada' });
  });

  it('stores entries that began at the same time with the later end first', async () => {
    const ada = await createAda();

    const response = await patch(ada.id, {
      experience: [
        { title: 'Short', company: 'A', startDate: '2021-01', endDate: '2021-06' },
        { title: 'Long', company: 'B', startDate: '2021-01', endDate: '2023-05' },
      ],
      education: [
        { school: 'Short', degree: 'BSc', startYear: 2010, endYear: 2012 },
        { school: 'Long', degree: 'BSc', startYear: 2010, endYear: 2014 },
      ],
    });

    expect(response.status).toBe(200);
    const row = await profileRow(ada.id);
    expect(row?.experience.map((entry) => entry.title)).toEqual(['Long', 'Short']);
    expect(row?.education.map((entry) => entry.school)).toEqual(['Long', 'Short']);
  });

  it('updates the name on users', async () => {
    const ada = await createAda();

    const response = await patch(ada.id, { name: '  Augusta Ada King  ' });

    expect(response.status).toBe(200);
    const [user] = await db.select({ name: users.name }).from(users).where(eq(users.id, ada.id));
    expect(user?.name).toBe('Augusta Ada King');
  });

  it('answers 400 with a dotted path per problem', async () => {
    const ada = await createAda();

    const response = await patch(ada.id, {
      experience: [{ title: 'A', company: 'B', startDate: '2024-05', endDate: '2024-01' }],
      socialLinks: { github: 'https://evil.example/ada' },
    });

    expect(response.status).toBe(400);
    const { error } = apiErrorSchema.parse(response.body);
    expect(error.code).toBe('VALIDATION_ERROR');
    expect(error.details).toEqual([
      { path: 'socialLinks.github', message: expect.any(String) as string },
      { path: 'experience.0.endDate', message: "The end can't be before the start." },
    ]);
  });

  it('refuses a lone surrogate in an experience title at its path, instead of failing in Postgres', async () => {
    const ada = await createAda();

    const response = await patch(ada.id, {
      experience: [{ title: 'Bad \ud800', company: 'B', startDate: '2024-01', endDate: null }],
    });

    expect(response.status).toBe(400);
    expect(apiErrorSchema.parse(response.body).error.details).toEqual([
      { path: 'experience.0.title', message: 'Remove the invalid characters.' },
    ]);
  });

  it.each([
    ['an empty body', {}],
    ['an unknown key', { socialLink: {} }],
    ['null for a required field', { name: null }],
  ])('answers 400 for %s', async (_reason, body) => {
    const ada = await createAda();

    const response = await patch(ada.id, body);

    expect(response.status).toBe(400);
  });

  it('writes the name and the profile in one transaction: all or nothing', async () => {
    const ada = await createAda();

    await withFailingWrites('profiles', ada.id, async () => {
      const response = await patch(ada.id, { name: 'Changed', headline: 'Changed too' });
      expect(response.status).toBe(500);
    });

    const [user] = await db.select({ name: users.name }).from(users).where(eq(users.id, ada.id));
    expect(user?.name).toBe('Ada Lovelace');
    expect((await profileRow(ada.id))?.headline).toBe('First programmer');
  });

  it('creates the profile row when it is missing (upsert), instead of a 404', async () => {
    const user = await createUser();
    await db.delete(profiles).where(eq(profiles.userId, user.id));

    const response = await patch(user.id, { headline: 'Back again' });

    expect(response.status).toBe(200);
    expect((await profileRow(user.id))?.headline).toBe('Back again');
  });

  it("changes only the caller's rows", async () => {
    const ada = await createAda();
    const other = await createUser({ name: 'Charles Babbage' });

    await patch(ada.id, { name: 'Ada', headline: 'Mine' });

    const [user] = await db.select({ name: users.name }).from(users).where(eq(users.id, other.id));
    expect(user?.name).toBe('Charles Babbage');
    expect((await profileRow(other.id))?.headline).toBeNull();
  });

  it('answers 401 when the account behind a valid token no longer exists', async () => {
    const user = await createUser();
    const token = await accessTokenFor(user.id);
    await db.delete(users).where(eq(users.id, user.id));

    const response = await request(app)
      .patch('/api/v1/users/me/profile')
      .set('Authorization', `Bearer ${token}`)
      .send({ headline: 'Ghost' });

    expect(response.status).toBe(401);
  });
});
