import { describe, expect, it } from 'vitest';
import type { ProfileRow } from './users.repository';
import { toPublicProfile } from './users.service';

const row: ProfileRow = {
  username: 'ada',
  name: 'Ada Lovelace',
  avatar_url: null,
  joined_at: '2026-12-18',
  headline: 'First programmer',
  bio: null,
  location: null,
  portfolio_url: null,
  social_links: {},
  experience: [],
  education: [],
  skills: [{ name: 'Go', slug: 'go' }],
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
    });
  });

  it('never copies a column it does not know, even if the query returned one', () => {
    const leaky = { ...row, email: 'ada@example.com', password_hash: 'x' } as ProfileRow;
    expect(Object.keys(toPublicProfile(leaky))).not.toContain('email');
    expect(JSON.stringify(toPublicProfile(leaky))).not.toContain('ada@example.com');
  });
});
