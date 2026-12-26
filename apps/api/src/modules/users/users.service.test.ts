import { describe, expect, it } from 'vitest';
import type { ProfileRow } from './users.repository';
import { sortEducation, sortExperience, toPublicProfile } from './users.service';

const row: ProfileRow = {
  username: 'ada',
  name: 'Ada Lovelace',
  avatar_url: null,
  has_own_avatar: false,
  joined_at: '2026-12-18',
  headline: 'First programmer',
  bio: null,
  location: null,
  portfolio_url: null,
  social_links: {},
  experience: [],
  education: [],
  skills: [{ name: 'Go', slug: 'go' }],
  follower_count: 3,
  following_count: 2,
  post_count: 5,
  github: null,
};

describe('toPublicProfile', () => {
  it('maps the row field by field', () => {
    expect(toPublicProfile(row)).toEqual({
      username: 'ada',
      name: 'Ada Lovelace',
      avatarUrl: null,
      joinedAt: '2026-12-18',
      headline: 'First programmer',
      bio: null,
      location: null,
      portfolioUrl: null,
      socialLinks: {},
      experience: [],
      education: [],
      skills: [{ name: 'Go', slug: 'go' }],
      followerCount: 3,
      followingCount: 2,
      postCount: 5,
      github: null,
    });
  });

  it('maps the GitHub part field by field, adding the profile URL', () => {
    const github = {
      login: 'ada-gh',
      last_synced_at: '2026-12-18T09:30:00.000Z',
      repositories: [
        {
          name: 'engine',
          description: null,
          html_url: 'https://github.com/ada-gh/engine',
          language: 'Rust',
          stars: 5,
          forks: 1,
          pushed_on: '2026-12-01',
          github_repo_id: 42, // never copied, even if the query returned it
        },
      ],
    };
    expect(toPublicProfile({ ...row, github }).github).toEqual({
      login: 'ada-gh',
      profileUrl: 'https://github.com/ada-gh',
      lastSyncedAt: '2026-12-18T09:30:00.000Z',
      repositories: [
        {
          name: 'engine',
          description: null,
          htmlUrl: 'https://github.com/ada-gh/engine',
          language: 'Rust',
          stars: 5,
          forks: 1,
          pushedOn: '2026-12-01',
        },
      ],
    });
  });

  it('never copies a column it does not know, even if the query returned one', () => {
    const leaky = { ...row, email: 'ada@example.com', password_hash: 'x' } as ProfileRow;
    expect(Object.keys(toPublicProfile(leaky))).not.toContain('email');
    expect(JSON.stringify(toPublicProfile(leaky))).not.toContain('ada@example.com');
  });
});

describe('sortExperience', () => {
  const entry = (title: string, startDate: string, endDate: string | null) => ({
    title,
    company: 'Acme',
    startDate,
    endDate,
  });

  it('puts current roles first, then the newest start, then the newest end', () => {
    const entries = [
      entry('old', '2015-01', '2016-01'),
      entry('current, older start', '2020-01', null),
      entry('recent', '2022-01', '2023-01'),
      entry('current, newer start', '2024-01', null),
      entry('recent, longer', '2022-01', '2024-01'),
    ];
    // In both directions: a wrong comparison can look right for one order of the input.
    for (const input of [entries, entries.toReversed()]) {
      expect(sortExperience(input).map((e) => e.title)).toEqual([
        'current, newer start',
        'current, older start',
        'recent, longer',
        'recent',
        'old',
      ]);
    }
  });

  it('keeps the given order for exact ties, and does not modify its input', () => {
    const input = [entry('first', '2020-01', null), entry('second', '2020-01', null)];
    expect(sortExperience(input).map((e) => e.title)).toEqual(['first', 'second']);
    expect(sortExperience([...input].reverse()).map((e) => e.title)).toEqual(['second', 'first']);
    expect(input.map((e) => e.title)).toEqual(['first', 'second']);
  });
});

describe('sortEducation', () => {
  it('puts ongoing studies first, then the newest start, then the newest end', () => {
    const entries = [
      { school: 'A', degree: 'x', startYear: 2010, endYear: 2014 },
      { school: 'B', degree: 'x', startYear: 2020, endYear: null },
      { school: 'C', degree: 'x', startYear: 2016, endYear: 2018 },
      { school: 'D', degree: 'x', startYear: 2016, endYear: 2021 },
    ];
    for (const input of [entries, entries.toReversed()]) {
      expect(sortEducation(input).map((e) => e.school)).toEqual(['B', 'D', 'C', 'A']);
    }
  });
});
