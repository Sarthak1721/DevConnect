import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  educationEntrySchema,
  experienceEntrySchema,
  portfolioUrlSchema,
  profileFieldsSchema,
  profileUpdateSchema,
  publicProfileSchema,
  socialLinksSchema,
} from './profile';

/** Path and message of every issue, for compact assertions. */
function issues(result: { error?: { issues: { path: PropertyKey[]; message: string }[] } }) {
  return result.error?.issues.map((issue) => ({
    path: issue.path.join('.'),
    message: issue.message,
  }));
}

/** Bytes of a string in UTF-8 (this package has no Buffer or TextEncoder types). */
function utf8Bytes(value: string): number {
  let bytes = 0;
  for (const char of value) {
    const codePoint = char.codePointAt(0) ?? 0;
    bytes += codePoint < 0x80 ? 1 : codePoint < 0x800 ? 2 : codePoint < 0x10000 ? 3 : 4;
  }
  return bytes;
}

// A fixed "now" for every date rule: 15 June 2026, midday UTC.
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-06-15T12:00:00Z'));
});
afterEach(() => {
  vi.useRealTimers();
});

describe('portfolioUrlSchema', () => {
  it('stores the canonical form of an http(s) link', () => {
    expect(portfolioUrlSchema.parse('  HTTPS://Example.COM/Me ')).toBe('https://example.com/Me');
    expect(portfolioUrlSchema.parse('http://example.com')).toBe('http://example.com/');
  });

  it('turns empty text into null', () => {
    expect(portfolioUrlSchema.parse('  ')).toBeNull();
    expect(portfolioUrlSchema.parse(null)).toBeNull();
  });

  it.each([
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'ftp://example.com/',
    'example.com',
    'https://user:secret@example.com/',
    `https://example.com/${'a'.repeat(2048)}`,
  ])('refuses %j', (value) => {
    expect(portfolioUrlSchema.safeParse(value).success).toBe(false);
  });
});

describe('socialLinksSchema', () => {
  it('keeps the links that are set, in canonical https form', () => {
    expect(
      socialLinksSchema.parse({
        github: 'HTTPS://GitHub.com/ada',
        linkedin: 'https://in.linkedin.com/in/ada',
        x: 'https://twitter.com/ada',
        website: '',
      }),
    ).toEqual({
      github: 'https://github.com/ada',
      linkedin: 'https://in.linkedin.com/in/ada',
      x: 'https://twitter.com/ada',
    });
  });

  it.each([
    ['http instead of https', 'website', 'http://example.com/'],
    ['javascript:', 'website', 'javascript:alert(1)'],
    ['a look-alike host', 'github', 'https://github.com.evil.example/ada'],
    ['a host that only ends with the name', 'github', 'https://evilgithub.com/ada'],
    ['credentials before the host', 'github', 'https://github.com@evil.example/'],
    ['another site', 'linkedin', 'https://example.com/in/ada'],
    ['another site for X', 'x', 'https://x.com.evil.example/ada'],
  ])('refuses %s', (_reason, key, value) => {
    const result = socialLinksSchema.safeParse({ [key]: value });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual([key]);
  });

  it('refuses keys other than the four known ones', () => {
    expect(socialLinksSchema.safeParse({ mastodon: 'https://example.social/@ada' }).success).toBe(
      false,
    );
  });
});

describe('experienceEntrySchema', () => {
  const entry = { title: 'Engineer', company: 'Acme', startDate: '2024-03', endDate: null };

  it('accepts a current role and leaves an empty description out', () => {
    expect(experienceEntrySchema.parse({ ...entry, description: '  ' })).toEqual({
      ...entry,
      description: undefined,
    });
  });

  it.each([
    ['not a month', { startDate: '2024-13' }, 'startDate'],
    ['the wrong format', { startDate: '03/2024' }, 'startDate'],
    ['too old', { startDate: '1949-12' }, 'startDate'],
    ['in the future', { startDate: '2026-07' }, 'startDate'],
    ['an end before the start', { endDate: '2024-02' }, 'endDate'],
    ['an end in the future', { endDate: '2026-07' }, 'endDate'],
    ['an empty title', { title: '  ' }, 'title'],
    ['a long description', { description: 'x'.repeat(501) }, 'description'],
  ])('refuses %s', (_reason, change, path) => {
    const result = experienceEntrySchema.safeParse({ ...entry, ...change });
    expect(issues(result)?.map((issue) => issue.path)).toEqual([path]);
  });

  it('accepts the current month, judged by the UTC+14 calendar', () => {
    vi.setSystemTime(new Date('2026-06-30T10:00:00Z')); // already 1 July in UTC+14
    expect(experienceEntrySchema.safeParse({ ...entry, startDate: '2026-07' }).success).toBe(true);
  });
});

describe('educationEntrySchema', () => {
  const entry = { school: 'Example College', degree: 'BTech', startYear: 2023, endYear: 2027 };

  it('accepts an expected graduation up to 10 years ahead', () => {
    expect(educationEntrySchema.safeParse({ ...entry, endYear: 2036 }).success).toBe(true);
    expect(issues(educationEntrySchema.safeParse({ ...entry, endYear: 2037 }))).toEqual([
      { path: 'endYear', message: 'Use an expected end year up to 2036.' },
    ]);
  });

  it.each([
    ['an end before the start', { endYear: 2022 }, 'endYear'],
    ['a start in the future', { startYear: 2027 }, 'startYear'],
    ['a fractional year', { startYear: 2023.5 }, 'startYear'],
    ['a year as text', { startYear: '2023' }, 'startYear'],
  ])('refuses %s', (_reason, change, path) => {
    const result = educationEntrySchema.safeParse({ ...entry, ...change });
    expect(issues(result)?.map((issue) => issue.path)).toEqual([path]);
  });
});

describe('profileUpdateSchema', () => {
  it('keeps omitted fields out of the result (partial update)', () => {
    expect(profileUpdateSchema.parse({ headline: ' Hi ' })).toEqual({ headline: 'Hi' });
  });

  it('clears nullable fields with null or empty text', () => {
    expect(profileUpdateSchema.parse({ bio: null, location: '' })).toEqual({
      bio: null,
      location: null,
    });
  });

  it('refuses an empty body and unknown keys', () => {
    expect(issues(profileUpdateSchema.safeParse({}))).toEqual([
      { path: '', message: 'Send at least one field.' },
    ]);
    expect(profileUpdateSchema.safeParse({ socialLink: {} }).success).toBe(false);
  });

  it('refuses null for fields that cannot be cleared', () => {
    expect(profileUpdateSchema.safeParse({ name: null }).success).toBe(false);
    expect(profileUpdateSchema.safeParse({ experience: null }).success).toBe(false);
  });

  it('reports nested problems with dotted paths', () => {
    const result = profileUpdateSchema.safeParse({
      experience: [{ title: 'A\ud800', company: 'Acme', startDate: '2024-01', endDate: null }],
      socialLinks: { github: 'https://example.com/ada' },
    });
    expect(issues(result)).toEqual([
      { path: 'socialLinks.github', message: expect.stringMatching(/github\.com/) as string },
      { path: 'experience.0.title', message: 'Remove the invalid characters.' },
    ]);
  });

  it('counts the bio in code points, like the database: 2000 emoji pass, 2001 fail', () => {
    expect(profileUpdateSchema.safeParse({ bio: '😀'.repeat(2000) }).success).toBe(true);
    expect(profileUpdateSchema.safeParse({ bio: '😀'.repeat(2001) }).success).toBe(false);
  });

  it('lets the editor pick the fields of one section', () => {
    const basics = profileFieldsSchema.pick({ name: true, headline: true });
    expect(basics.parse({ name: ' Ada ', headline: '' })).toEqual({ name: 'Ada', headline: null });
  });
});

describe('publicProfileSchema', () => {
  const profile = {
    username: 'ada',
    name: 'Ada',
    avatarUrl: null,
    joinedAt: '2026-01-01',
    headline: null,
    bio: null,
    location: null,
    portfolioUrl: null,
    socialLinks: {},
    experience: [],
    education: [],
    skills: [],
    github: null,
  };

  it('reads the counts, and accepts the previous API that sends none', () => {
    const counts = { followerCount: 3, followingCount: 0, postCount: 7 };
    expect(publicProfileSchema.parse({ ...profile, ...counts })).toEqual({ ...profile, ...counts });
    expect(publicProfileSchema.parse(profile)).toEqual(profile);
  });

  it('refuses a count that is not a number', () => {
    expect(publicProfileSchema.safeParse({ ...profile, followerCount: '3' }).success).toBe(false);
  });
});

describe('the largest valid profile', () => {
  it('fits in the API body limit (100 kB = 102,400 bytes)', () => {
    // Worst case: every character is a 4-byte emoji, every field at its maximum.
    const emoji = (count: number) => '😀'.repeat(count);
    const longUrl = (base: string) => `${base}${'a'.repeat(2048 - base.length)}`;
    const profile = {
      name: emoji(50),
      headline: emoji(120),
      location: emoji(100),
      bio: emoji(2000),
      portfolioUrl: longUrl('https://example.com/'),
      socialLinks: {
        github: longUrl('https://github.com/'),
        linkedin: longUrl('https://www.linkedin.com/in/'),
        x: longUrl('https://x.com/'),
        website: longUrl('https://example.com/'),
      },
      experience: Array.from({ length: 20 }, () => ({
        title: emoji(100),
        company: emoji(100),
        startDate: '2020-01',
        endDate: '2021-12',
        description: emoji(500),
      })),
      education: Array.from({ length: 20 }, () => ({
        school: emoji(100),
        degree: emoji(100),
        startYear: 2016,
        endYear: 2020,
      })),
    };

    // It is valid, and the stored form is exactly what was sent.
    expect(profileUpdateSchema.parse(profile)).toEqual(profile);

    const bytes = utf8Bytes(JSON.stringify(profile));
    // The exact figure is deterministic, so it is asserted (and quoted in docs/api.md): if a limit
    // changes, this test says by how much the worst case moved.
    expect(bytes).toBe(94_337);
    expect(bytes).toBeLessThan(102_400);
  });
});
